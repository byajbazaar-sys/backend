import { HttpException, Inject, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { z } from 'zod';

import { AiConfig } from '../../ai.config';
import {
  actionPayloadHash,
  actorCan,
  AiActionView,
  AiActor,
  AiBusinessError,
  AiCard,
  EAiActionStatus,
  EAiAuditEvent,
} from '../../application/domain';
import { AI_ACTIONS_REPOSITORY, AI_AUDIT_LOG, IAiActionsRepository, IAiAuditLog } from '../../application/ports';
import { AiActionsService } from '../../application/services/ai-actions.service';
import { AiTool, AiToolContext, AiToolOutcome, isWriteTool } from '../../application/tools/ai-tool';
import { parseToolInput } from '../../application/tools/ai-tool-input';
import { AiToolRegistry, toolWireName } from '../../application/tools/ai-tool-registry';
import { MCP_TOOL_TEXT } from '../domain/mcp-tool-catalog';
import { AI_MCP_ACCESS, AiMcpPrincipal, IAiMcpAccess } from '../ports/mcp.ports';

interface SecurityScheme {
  type: 'oauth2';
  scopes: string[];
}

/** A tool as MCP clients list it (MCP tool descriptor plus ChatGPT's securitySchemes / _meta keys). */
export interface McpToolDescriptor {
  name: string;
  title: string;
  description: string;
  inputSchema: { type: 'object'; [key: string]: unknown };
  outputSchema?: { type: 'object'; [key: string]: unknown };
  annotations: {
    title: string;
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  };
  securitySchemes: SecurityScheme[];
  _meta: Record<string, unknown>;
}

/** A tools/call result: JSON for the model in structuredContent, the same JSON as text for older clients. */
export interface McpCallResult {
  content: { type: 'text'; text: string }[];
  structuredContent: Record<string, unknown>;
  isError?: boolean;
  _meta?: Record<string, unknown>;
}

const PROFILE_TOOL = 'account_profile';
const CONFIRM_TOOL = 'confirm_action';
const CANCEL_TOOL = 'cancel_action';

const actionRef = z.strictObject({
  actionId: z.uuid().describe('The actionId of the preview.'),
  payloadHash: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .describe('The payloadHash of the same preview — it binds the confirmation to exactly what the user saw.'),
});
const cancelRef = z.strictObject({ actionId: z.uuid().describe('The actionId of the preview.') });

/** JSON Schema of a tool input for MCP clients (constraints kept: the client validates arguments too). */
function inputSchemaOf(schema: z.ZodType): McpToolDescriptor['inputSchema'] {
  const json = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>;
  delete json.$schema;
  return { ...json, type: 'object' };
}

/** Write tools only prepare previews here; their descriptions say how ChatGPT confirms them. */
function previewDescription(description: string): string {
  return (
    `${description.replace(/ in the app/g, '').replace(/tap Confirm/g, 'confirm it')} ` +
    'This tool saves nothing: it returns a preview with an actionId and payloadHash. Show the preview to the user; ' +
    'only after they clearly agree, call confirm_action with them (or cancel_action if they decline).'
  );
}

const quoted = (text: string) => text.replace(/["\\]/g, "'");

/** Adds `shop=<id>` so a link opens in the connected shop (the web app switches to it). */
function withShop(path: string, shopId: string): string {
  return `${path}${path.includes('?') ? '&' : '?'}shop=${encodeURIComponent(shopId)}`;
}

/**
 * ByajBazaar AI's tools over MCP (the ChatGPT plugin). Same tools, same rules as the in-app assistant — strict zod
 * input, the module permission checked on every call, reads minimised — with ChatGPT as the model:
 *  - a connection sees only the tools its scopes allow (scopes narrow the person's role, never widen it);
 *  - writes become previews stored as pending actions (the assistant's lifecycle: 15-minute expiry, payload hash,
 *    one execution) and run only through confirm_action after the user agrees in the chat;
 *  - a missing scope answers with an OAuth challenge (`mcp/www_authenticate`) so ChatGPT can ask to connect again.
 */
@Injectable()
export class AiMcpToolsService {
  constructor(
    private readonly config: AiConfig,
    private readonly registry: AiToolRegistry,
    private readonly actions: AiActionsService,
    @Inject(AI_ACTIONS_REPOSITORY) private readonly actionsRepo: IAiActionsRepository,
    @Inject(AI_AUDIT_LOG) private readonly audit: IAiAuditLog,
    @Inject(AI_MCP_ACCESS) private readonly access: IAiMcpAccess,
    @InjectPinoLogger(AiMcpToolsService.name) private readonly logger: PinoLogger,
  ) {}

  // ------------------------------------------------------------------ tools/list

  list(principal: AiMcpPrincipal): McpToolDescriptor[] {
    const tools = this.exposed().filter(
      (tool) => !tool.permission.module || actorCan(principal.actor, tool.permission.module, tool.permission.level),
    );
    const descriptors = tools.map((tool) => this.describe(tool));
    if (tools.some(isWriteTool)) descriptors.push(this.confirmTool(), this.cancelTool());
    descriptors.push(this.profileTool());
    return descriptors;
  }

  /** Assistant tools opted in for MCP and available now, in a stable order. */
  private exposed(): AiTool[] {
    return this.registry
      .all()
      .filter((tool) => MCP_TOOL_TEXT[tool.action] && (tool.available?.() ?? true))
      .sort((a, b) => a.action.localeCompare(b.action));
  }

  private describe(tool: AiTool): McpToolDescriptor {
    const text = MCP_TOOL_TEXT[tool.action];
    const write = isWriteTool(tool);
    const scope = tool.permission.module ? this.access.scopeFor(tool.permission.module, tool.permission.level) : null;
    const securitySchemes: SecurityScheme[] = [{ type: 'oauth2', scopes: scope ? [scope] : [] }];
    return {
      name: toolWireName(tool.action),
      title: text.title,
      description: write
        ? previewDescription(tool.mcpDescription ?? tool.description)
        : (tool.mcpDescription ?? tool.description),
      inputSchema: inputSchemaOf(tool.input),
      // Previews save nothing (confirm_action does), so every assistant tool is read-only here.
      annotations: {
        title: text.title,
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: !write,
        openWorldHint: false,
      },
      securitySchemes,
      _meta: {
        securitySchemes,
        'openai/toolInvocation/invoking': text.invoking,
        'openai/toolInvocation/invoked': text.invoked,
      },
    };
  }

  private confirmTool(): McpToolDescriptor {
    const securitySchemes: SecurityScheme[] = [{ type: 'oauth2', scopes: [] }];
    return {
      name: CONFIRM_TOOL,
      title: 'Confirm and save a preview',
      description:
        'Carries out a preview exactly as it was shown — a new or changed item, customer, loan, payment, deposit or ' +
        'sales bill (saving a bill marks its items sold); an ' +
        'AI photoshoot or reel started; Instagram posts scheduled (they go out publicly) or a scheduled post ' +
        'cancelled. The only tool that changes shop data; some changes (cancelling a post) cannot be undone. Call it ' +
        'only after the user clearly agreed to that preview in this chat. Send the actionId and payloadHash the ' +
        'preview returned. Confirming the same preview again returns the same result.',
      inputSchema: inputSchemaOf(actionRef),
      annotations: {
        title: 'Confirm and save a preview',
        readOnlyHint: false,
        // It can change or cancel existing records (item updates, cancelling a scheduled post).
        destructiveHint: true,
        idempotentHint: true,
        // Scheduled Instagram posts go out publicly.
        openWorldHint: true,
      },
      securitySchemes,
      _meta: {
        securitySchemes,
        'openai/toolInvocation/invoking': 'Saving in ByajBazaar…',
        'openai/toolInvocation/invoked': 'Saved in ByajBazaar',
      },
    };
  }

  private cancelTool(): McpToolDescriptor {
    const securitySchemes: SecurityScheme[] = [{ type: 'oauth2', scopes: [] }];
    return {
      name: CANCEL_TOOL,
      title: 'Cancel a preview',
      description: 'Discards a preview the user does not want (nothing is saved). Send its actionId.',
      inputSchema: inputSchemaOf(cancelRef),
      annotations: {
        title: 'Cancel a preview',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      securitySchemes,
      _meta: {
        securitySchemes,
        'openai/toolInvocation/invoking': 'Cancelling…',
        'openai/toolInvocation/invoked': 'Cancelled',
      },
    };
  }

  private profileTool(): McpToolDescriptor {
    const securitySchemes: SecurityScheme[] = [{ type: 'oauth2', scopes: [] }];
    return {
      name: PROFILE_TOOL,
      title: 'Connected ByajBazaar account',
      description: 'Which ByajBazaar shop and person this connection works for.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      outputSchema: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          email: { type: 'string' },
          nickname: { type: 'string' },
        },
        required: ['id'],
        additionalProperties: false,
      },
      annotations: {
        title: 'Connected ByajBazaar account',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
      securitySchemes,
      _meta: {
        securitySchemes,
        'openai/profile': true,
        'openai/toolInvocation/invoking': 'Checking the account…',
        'openai/toolInvocation/invoked': 'Account checked',
      },
    };
  }

  // ------------------------------------------------------------------ tools/call

  /** One tools/call. Never throws: every failure is a tool result the model can explain. */
  async call(principal: AiMcpPrincipal, name: string, args: unknown, request: Request): Promise<McpCallResult> {
    try {
      if (name === PROFILE_TOOL) return await this.profile(principal);
      if (name === CONFIRM_TOOL) return await this.confirm(principal, args, request);
      if (name === CANCEL_TOOL) return await this.cancel(principal, args);

      const tool = this.registry.byWireName(name);
      if (!tool || !MCP_TOOL_TEXT[tool.action] || !(tool.available?.() ?? true)) {
        return this.error('unknown_tool', `There is no tool named ${String(name).slice(0, 64)}.`);
      }
      const denied = this.checkAccess(principal, tool, request);
      if (denied) return denied;
      const plan = await this.access.planProblem(principal, request);
      if (plan) return this.error('plan_required', plan);

      const parsed = parseToolInput(tool.input, args ?? {});
      if (!parsed.success) {
        const issues = parsed.error.issues.slice(0, 6).map((i) => `${i.path.join('.') || 'input'}: ${i.message}`);
        return this.error('invalid_input', 'The tool arguments are not valid.', { issues });
      }
      // A screen link is only a link (the web app applies the person's own role), so it is checked against the role.
      const actor: AiActor =
        tool.action === 'app.navigate'
          ? { ...principal.actor, permissions: principal.rolePermissions }
          : principal.actor;
      const ctx: AiToolContext = { actor, conversationId: '', now: new Date() };
      const outcome = isWriteTool(tool) ? await tool.prepare(parsed.data, ctx) : await tool.run(parsed.data, ctx);
      return await this.fromOutcome(principal, tool, outcome, ctx);
    } catch (err) {
      if (err instanceof AiBusinessError) return this.error(err.code.toLowerCase(), err.message);
      if (err instanceof HttpException) return this.fromHttpError(err);
      this.logger.error({ err, tool: String(name).slice(0, 64) }, 'MCP tool failed');
      return this.error('tool_failed', 'The tool failed. Tell the user it did not work and to try again later.');
    }
  }

  /** The scope (connect again) or the role (ask the owner) may be missing. */
  private checkAccess(principal: AiMcpPrincipal, tool: AiTool, request: Request): McpCallResult | null {
    const { module, level } = tool.permission;
    if (!module || actorCan(principal.actor, module, level)) return null;
    const scope = this.access.scopeFor(module, level);
    const roleAllows = actorCan({ ...principal.actor, permissions: principal.rolePermissions }, module, level);
    if (scope && roleAllows) {
      return this.stepUp(
        principal,
        scope,
        request,
        `This needs the "${scope}" permission, which this connection was not given. Connect ByajBazaar again and allow it.`,
      );
    }
    return this.error(
      'permission_denied',
      `The user's role in this shop does not allow ${level === 'edit' ? 'changing' : 'viewing'} ${module}. They can ask the shop owner.`,
    );
  }

  private async fromOutcome(
    principal: AiMcpPrincipal,
    tool: AiTool,
    outcome: AiToolOutcome,
    ctx: AiToolContext,
  ): Promise<McpCallResult> {
    switch (outcome.kind) {
      case 'result': {
        const data = tool.output.safeParse(outcome.data);
        if (!data.success) {
          this.logger.error(
            { action: tool.action, issues: data.error.issues.slice(0, 3) },
            'MCP tool data off its schema',
          );
          return this.error('tool_failed', 'The tool failed.');
        }
        if (tool.auditReads) {
          await this.audit.record({
            event: EAiAuditEvent.ToolExecuted,
            shopId: principal.actor.shopId,
            actorUserId: principal.actor.actorUserId,
            action: tool.action,
            data: { channel: 'mcp', grantId: principal.grantId },
          });
        }
        const links = this.linksFor(principal, outcome.card, data.data);
        return this.ok({
          status: 'ok',
          data: data.data,
          ...links,
          ...(tool.action === 'labels.print'
            ? {
                instruction:
                  'Give the user printUrl as a link. Opening it shows these labels in ByajBazaar’s label designer and ' +
                  'starts printing on their label printer (they can change the label stock there).',
              }
            : {}),
        });
      }
      case 'needs_input':
        return this.ok({
          status: 'needs_input',
          missing: outcome.missing,
          known: outcome.known,
          instruction: 'Ask the user for the missing details in one short question. Do not guess them.',
        });
      case 'ambiguous':
        return this.ok({
          status: 'ambiguous',
          message: outcome.message,
          candidates: outcome.candidates,
          instruction: 'List the choices briefly and ask the user which one they mean.',
        });
      case 'rejected':
        return this.ok({ status: 'rejected', message: outcome.message });
      case 'proposal':
        return this.storePreview(principal, tool, outcome, ctx);
    }
  }

  /** A write becomes a pending action — the same lifecycle as a preview card in the app. */
  private async storePreview(
    principal: AiMcpPrincipal,
    tool: AiTool,
    outcome: Extract<AiToolOutcome, { kind: 'proposal' }>,
    ctx: AiToolContext,
  ): Promise<McpCallResult> {
    if (!isWriteTool(tool)) return this.error('tool_failed', 'The tool failed.');
    const parameters = tool.parameters.safeParse(outcome.parameters);
    if (!parameters.success) {
      this.logger.error({ action: tool.action, issues: parameters.error.issues.slice(0, 3) }, 'MCP preview off schema');
      return this.error('tool_failed', 'The tool failed.');
    }
    const { actor } = principal;
    const payload: Record<string, unknown> = parameters.data;
    const action = await this.actionsRepo.create({
      conversationId: null,
      turnIndex: null,
      shopId: actor.shopId,
      actorUserId: actor.actorUserId,
      action: tool.action,
      intent: tool.intent,
      parameters: payload,
      preview: outcome.preview,
      payloadHash: actionPayloadHash({
        action: tool.action,
        parameters: payload,
        shopId: actor.shopId,
        actorUserId: actor.actorUserId,
      }),
      status: EAiActionStatus.AwaitingConfirmation,
      expiresAt: new Date(ctx.now.getTime() + this.config.limits.pendingActionTtlMs),
    });
    await this.audit.record({
      event: EAiAuditEvent.ActionProposed,
      shopId: actor.shopId,
      actorUserId: actor.actorUserId,
      actionId: action.id,
      action: tool.action,
      data: {
        channel: 'mcp',
        grantId: principal.grantId,
        lifecycle: [EAiActionStatus.Proposed, EAiActionStatus.Validated, EAiActionStatus.AwaitingConfirmation],
        expiresAt: action.expiresAt.toISOString(),
      },
    });
    const preview = outcome.preview;
    return this.ok({
      status: 'awaiting_confirmation',
      actionId: action.id,
      payloadHash: action.payloadHash,
      expiresAt: action.expiresAt.toISOString(),
      preview: {
        title: preview.title,
        summary: preview.summary,
        fields: preview.fields.map((f) => ({ label: f.label, value: f.value })),
        ...(preview.changes?.length
          ? { changes: preview.changes.map((c) => ({ label: c.label, from: c.from, to: c.to })) }
          : {}),
        warnings: preview.warnings ?? [],
      },
      instruction:
        'Nothing is saved yet. Show this preview to the user (and any warnings) and ask them to confirm. Only after ' +
        'they clearly say yes, call confirm_action with this actionId and payloadHash. If they say no, call cancel_action.',
    });
  }

  private async confirm(principal: AiMcpPrincipal, args: unknown, request: Request): Promise<McpCallResult> {
    const parsed = actionRef.safeParse(args ?? {});
    if (!parsed.success) return this.error('invalid_input', 'Send the actionId and payloadHash of the preview.');
    const current = await this.actions.get(principal.actor, parsed.data.actionId);
    const tool = this.registry.get(current.action);
    if (tool) {
      const denied = this.checkAccess(principal, tool, request);
      if (denied) return denied;
    }
    const plan = await this.access.planProblem(principal, request);
    if (plan) return this.error('plan_required', plan);
    const done = await this.actions.confirm(principal.actor, parsed.data.actionId, parsed.data.payloadHash);
    return this.ok(this.actionResult(principal, done));
  }

  private async cancel(principal: AiMcpPrincipal, args: unknown): Promise<McpCallResult> {
    const parsed = cancelRef.safeParse(args ?? {});
    if (!parsed.success) return this.error('invalid_input', 'Send the actionId of the preview.');
    const done = await this.actions.cancel(principal.actor, parsed.data.actionId);
    return this.ok(this.actionResult(principal, done));
  }

  private actionResult(principal: AiMcpPrincipal, view: AiActionView): Record<string, unknown> {
    return {
      status: view.status === EAiActionStatus.Completed ? 'completed' : view.status.toLowerCase(),
      actionId: view.id,
      action: view.action,
      ...(view.result?.summary ? { summary: view.result.summary } : {}),
      ...(view.error ? { error: view.error } : {}),
      ...this.linksFor(principal, view.result?.card, undefined),
    };
  }

  private async profile(principal: AiMcpPrincipal): Promise<McpCallResult> {
    const p = await this.access.profile(principal);
    const name = [p.shopName, p.personName].filter(Boolean).join(' — ') || 'ByajBazaar shop';
    return this.ok({
      id: `${principal.actor.actorUserId}:${principal.actor.shopId}`,
      name,
      ...(p.email ? { email: p.email } : {}),
      ...(p.shopName ? { nickname: p.shopName } : {}),
    });
  }

  // ------------------------------------------------------------------ results

  /** Web app links for what a card shows (opening in the connected shop). */
  private linksFor(principal: AiMcpPrincipal, card: AiCard | undefined, data: unknown): Record<string, unknown> {
    const url = (path: string) => this.access.webUrl(withShop(path, principal.actor.shopId));
    switch (card?.type) {
      case 'label_print': {
        const path = (data as { path?: unknown } | undefined)?.path;
        return typeof path === 'string' && path.startsWith('/') ? { printUrl: url(path) } : {};
      }
      case 'navigation':
        return { url: url(card.path) };
      case 'bill': {
        // The bill screen prints, downloads (PDF) or opens WhatsApp sharing by itself with these parameters.
        const page = `/bills/${card.billId}`;
        return {
          url: url(page),
          printUrl: url(`${page}?print=1`),
          pdfUrl: url(`${page}?download=1`),
          whatsappUrl: url(`${page}?whatsapp=1`),
        };
      }
      case 'inventory_item':
        return card.item.id ? { url: url(`/inventory/${card.item.id}`) } : {};
      case 'search_results':
        return {
          links: card.items
            .filter((i) => i.id)
            .slice(0, 20)
            .map((i) => ({ title: `${i.itemName}${i.sku ? ` (${i.sku})` : ''}`, url: url(`/inventory/${i.id}`) })),
        };
      case 'records':
        return {
          links: card.rows
            .filter((r) => r.path)
            .slice(0, 20)
            .map((r) => ({ title: r.title, url: url(r.path) })),
          ...(card.morePath ? { seeAllUrl: url(card.morePath) } : {}),
        };
      default:
        return {};
    }
  }

  /** An OAuth challenge in the tool result: ChatGPT offers to connect again with the scope added. */
  private stepUp(principal: AiMcpPrincipal, scope: string, request: Request, message: string): McpCallResult {
    const { resourceMetadata } = this.access.endpoints(request);
    const scopes = [...new Set([...principal.scopes, scope])].join(' ');
    return {
      ...this.error('insufficient_scope', message, { scope }),
      _meta: {
        'mcp/www_authenticate': [
          `Bearer resource_metadata="${resourceMetadata}", error="insufficient_scope", scope="${scopes}", error_description="${quoted(message)}"`,
        ],
      },
    };
  }

  private fromHttpError(err: HttpException): McpCallResult {
    const body = err.getResponse();
    const detail = (typeof body === 'object' && body ? body : { message: body }) as {
      code?: string;
      message?: unknown;
    };
    const message = Array.isArray(detail.message)
      ? detail.message.join('; ')
      : typeof detail.message === 'string'
        ? detail.message
        : err.message;
    const code = detail.code?.toLowerCase() ?? (err.getStatus() === 404 ? 'not_found' : 'action_failed');
    return this.error(code, message);
  }

  private ok(structuredContent: Record<string, unknown>): McpCallResult {
    return { content: [{ type: 'text', text: JSON.stringify(structuredContent) }], structuredContent };
  }

  private error(code: string, message: string, extra: Record<string, unknown> = {}): McpCallResult {
    const structuredContent = { status: 'error', error: code, message, ...extra };
    return { content: [{ type: 'text', text: JSON.stringify(structuredContent) }], structuredContent, isError: true };
  }
}
