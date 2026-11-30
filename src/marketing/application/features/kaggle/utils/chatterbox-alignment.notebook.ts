/**
 * Python module written into the ChatterBox node on the GPU workers (patch_chatterbox in voice-worker.notebook.ts):
 * T3 Multilingual inference that stops each sentence when its text has been spoken — the official ChatterBox
 * alignment analyser, which the ComfyUI node had switched off, made safe for a long-running worker.
 *
 * Measured (GTX 1650, the node's own code, Whisper as the judge): sentences of 27-115 characters stopped at the end of
 * their text with every word spoken, 32-54 % fewer speech tokens, ~25 % faster per token; before, each one ran to the
 * token cap and ended in seconds of made-up words (seen in production: 13 s of gibberish after a 7.6 s answer).
 */
export const CHATTERBOX_ALIGNMENT_PY = String.raw`"""ByajBazaar patch of the FL ChatterBox node (written by patch_chatterbox): T3 Multilingual inference that stops a
sentence when its text has been spoken.

The node runs ChatterBox Multilingual without the alignment analyser that ends a sentence (it needs attention weights,
which newer transformers no longer return by default), so the model almost never stopped by itself: every sentence ran
to its token limit and was followed by seconds of made-up words. This is the official ChatterBox analyser for the
multilingual model (three aligned heads: layer 12 head 15, layer 13 head 11, layer 9 head 2), with the official
long-tail and repetition checks, made safe for a long-running worker:
  - only those three layers compute attention weights, and only in the one-token steps (the prompt pass runs exactly
    as before, so its causal mask is untouched on every transformers version); the other layers keep fast SDPA;
  - the hooks are removed after every sentence (the official code added new ones on every call);
  - no attention is requested from the other layers (the node asked every layer for it on every token: slow path);
  - anything unexpected → the node's own inference runs instead (and the token cap still bounds it).
"""
import copy
import logging

import torch
from transformers.generation.logits_process import (
    MinPLogitsWarper,
    RepetitionPenaltyLogitsProcessor,
    TopPLogitsWarper,
)

log = logging.getLogger("bb_chatterbox")
ALIGNED_HEADS = [(12, 15), (13, 11), (9, 2)]
MULTILINGUAL_TEXT_VOCAB = 2454
# What happened to the last sentences (the worker reports it): stopped at the end of the text, hit the token cap,
# ran without the analyser (no attention weights), or fell back to the node's own code.
STATS = {"stopped": 0, "capped": 0, "unaligned": 0, "fallback": 0, "error": None}


class _Spy:
    """Attention weights of the aligned heads, during the one-token steps only."""

    def __init__(self, tfmr):
        self.attn = [None] * len(ALIGNED_HEADS)
        self._undo = []
        for k, (layer, head) in enumerate(ALIGNED_HEADS):
            module = tfmr.layers[layer].self_attn
            # transformers >= 4.48 picks the attention function from the module's config: eager for this layer only.
            config = getattr(module, "config", None)
            if config is not None and getattr(config, "_attn_implementation", "eager") != "eager":
                own = copy.copy(config)
                own._attn_implementation = "eager"
                module.config = own
                self._undo.append(lambda m=module, c=config: setattr(m, "config", c))
            # Older transformers (LlamaSdpaAttention) fall back to eager attention when asked for the weights.
            original = module.forward

            def forward(*args, _original=original, **kwargs):
                kwargs["output_attentions"] = True
                return _original(*args, **kwargs)

            module.forward = forward
            self._undo.append(lambda m=module: m.__dict__.pop("forward", None))

            def hook(_module, _inputs, output, k=k, head=head):
                if isinstance(output, tuple) and len(output) > 1 and torch.is_tensor(output[1]):
                    self.attn[k] = output[1][0, head]  # (1, keys) — the conditional half of the CFG batch

            handle = module.register_forward_hook(hook)
            self._undo.append(handle.remove)

    def row(self):
        """Mean of the aligned heads for the last step, or None when this transformers gave no weights."""
        if any(a is None for a in self.attn):
            return None
        rows = [a[-1].float() for a in self.attn]
        width = min(r.shape[-1] for r in rows)
        out = torch.stack([r[:width] for r in rows]).mean(dim=0)
        self.attn = [None] * len(ALIGNED_HEADS)
        return out

    def remove(self):
        for undo in reversed(self._undo):
            try:
                undo()
            except Exception:
                pass
        self._undo = []


class _Analyzer:
    """The official AlignmentStreamAnalyzer heuristics, fed one step at a time (from the first generated token)."""

    def __init__(self, text_slice, eos_idx):
        self.i, self.j = text_slice
        self.eos_idx = eos_idx
        self.alignment = torch.zeros(0, self.j - self.i)
        self.frame = 0
        self.text_position = 0
        self.started = False
        self.complete = False
        self.completed_at = None

    def step(self, row, logits):
        chunk = row[self.i:self.j].detach().cpu().unsqueeze(0)  # (1, S)
        chunk[:, self.frame + 1:] = 0  # monotonic: cannot be further than one text token per frame
        self.alignment = torch.cat((self.alignment, chunk), dim=0)
        A = self.alignment
        T, S = A.shape
        position = int(chunk[-1].argmax())
        if -4 < position - self.text_position < 7:
            self.text_position = position
        false_start = (not self.started) and (A[-2:, -2:].max() > 0.1 or A[:, :4].max() < 0.5)
        self.started = not false_start
        self.complete = self.complete or self.text_position >= S - 3
        if self.complete and self.completed_at is None:
            self.completed_at = T
        long_tail = self.complete and bool(A[self.completed_at:, -3:].sum(dim=0).max() >= 5)  # ~200 ms on the end
        repetition = self.complete and bool(A[self.completed_at:, :-5].max(dim=1).values.sum() > 5)
        if position < S - 3 and S > 5:
            logits[..., self.eos_idx] = -(2 ** 15)  # not at the end of the text yet: no early stop
        if long_tail or repetition:
            logits = -(2 ** 15) * torch.ones_like(logits)
            logits[..., self.eos_idx] = 2 ** 15
        self.frame += 1
        return logits


def _inference(self, *, t3_cond, text_tokens, initial_speech_tokens=None, prepend_prompt_speech_tokens=None,
               num_return_sequences=1, max_new_tokens=None, stop_on_eos=True, do_sample=True, temperature=0.8,
               top_p=0.95, min_p=0.05, length_penalty=1.0, repetition_penalty=1.2, cfg_weight=0.5):
    """The node's own sampling loop (same processors, same order), plus the analyser."""
    from .inference.t3_hf_backend import T3HuggingfaceBackend

    assert prepend_prompt_speech_tokens is None
    text_tokens = torch.atleast_2d(text_tokens).to(dtype=torch.long, device=self.device)
    if initial_speech_tokens is None:
        initial_speech_tokens = self.hp.start_speech_token * torch.ones_like(text_tokens[:, :1])
    embeds, len_cond = self.prepare_input_embeds(t3_cond=t3_cond, text_tokens=text_tokens,
                                                 speech_tokens=initial_speech_tokens, cfg_weight=cfg_weight)
    if getattr(self, "_bb_backend", None) is None:
        self._bb_backend = T3HuggingfaceBackend(config=self.cfg, llama=self.tfmr, speech_enc=self.speech_emb,
                                                speech_head=self.speech_head, alignment_stream_analyzer=None)
    model = self._bb_backend
    self.patched_model = model
    device = embeds.device
    max_new_tokens = int(max_new_tokens or 1000)

    bos_token = torch.tensor([[self.hp.start_speech_token]], dtype=torch.long, device=device)
    bos_embed = self.speech_emb(bos_token) + self.speech_pos_emb.get_fixed_embedding(0)
    bos_embed = torch.cat([bos_embed, bos_embed])
    inputs_embeds = torch.cat([embeds, bos_embed], dim=1) if cfg_weight > 0 else embeds
    generated_ids = bos_token.clone()
    predicted = []
    top_p_warper = TopPLogitsWarper(top_p=top_p)
    min_p_warper = MinPLogitsWarper(min_p=min_p)
    repetition_penalty_processor = RepetitionPenaltyLogitsProcessor(penalty=float(repetition_penalty))

    # The prompt pass exactly as the node runs it.
    output = model(inputs_embeds=inputs_embeds, past_key_values=None, use_cache=True, output_attentions=True,
                   output_hidden_states=True, return_dict=True)
    past = output.past_key_values
    analyzer = _Analyzer((len_cond, len_cond + text_tokens.size(-1)), self.hp.stop_speech_token)
    spy = _Spy(self.tfmr)
    aligned = True
    stopped = False
    try:
        for i in range(max_new_tokens):
            logits = output.logits[:, -1, :]
            if cfg_weight > 0.0:
                logits = logits[0:1] + cfg_weight * (logits[0:1] - logits[1:2])
            logits = logits.squeeze(1)
            if i > 0 and aligned:
                row = spy.row()
                if row is None:
                    aligned = False  # this transformers gives no weights: the token cap alone ends the sentence
                else:
                    logits = analyzer.step(row, logits)
            if temperature != 1.0:
                logits = logits / temperature
            ids_for_proc = generated_ids[:1, ...]
            logits = repetition_penalty_processor(ids_for_proc, logits)
            logits = min_p_warper(ids_for_proc, logits)
            logits = top_p_warper(ids_for_proc, logits)
            probs = torch.softmax(logits, dim=-1)
            next_token = torch.multinomial(probs, num_samples=1)
            predicted.append(next_token)
            generated_ids = torch.cat([generated_ids, next_token], dim=1)
            if next_token.view(-1) == self.hp.stop_speech_token:
                stopped = True
                break
            next_token_embed = self.speech_emb(next_token) + self.speech_pos_emb.get_fixed_embedding(i + 1)
            if cfg_weight > 0.0:
                next_token_embed = torch.cat([next_token_embed, next_token_embed])
            output = model(inputs_embeds=next_token_embed, past_key_values=past, output_attentions=False,
                           output_hidden_states=True, return_dict=True)
            past = output.past_key_values
    finally:
        spy.remove()
    STATS["stopped" if stopped else "capped"] += 1
    if not aligned:
        STATS["unaligned"] += 1
    # One line per sentence in the engine log: the worker reports the last one (admin -> Kaggle health).
    print(f"BB T3: {len(predicted)} tokens, {'stopped at the end of the text' if stopped else 'token cap'}"
          f"{'' if aligned else ' (no attention weights)'}", flush=True)
    return torch.cat(predicted, dim=1)


def install(T3):
    """T3.inference → the analysed loop for the multilingual model; the node's own on any failure."""
    if getattr(T3, "_bb_original_inference", None) is not None:
        return
    original = T3.inference
    T3._bb_original_inference = original

    def inference(self, **kwargs):
        if getattr(self.hp, "text_tokens_dict_size", None) != MULTILINGUAL_TEXT_VOCAB:
            return original(self, **kwargs)
        try:
            with torch.inference_mode():
                return _inference(self, **kwargs)
        except Exception as exc:  # never worse than the node: its own loop
            STATS["fallback"] += 1
            STATS["error"] = f"{type(exc).__name__}: {exc}"[:200]
            log.warning("ByajBazaar alignment stop failed, using the node's inference: %s", exc)
            print(f"BB T3: the node's own inference ({STATS['error']})", flush=True)
            return original(self, **kwargs)

    T3.inference = inference
    try:
        import transformers
        version = transformers.__version__
    except Exception:
        version = "?"
    print(f"ChatterBox patch: alignment stop installed (transformers {version})", flush=True)
`;
