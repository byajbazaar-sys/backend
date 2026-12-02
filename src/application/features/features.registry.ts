import { JwtService } from '@nestjs/jwt';

import { SettingsApiController } from './api-access';
import { AuthController } from './auth';
import { BillChecksController, BillChecksInternalController, BillChecksService } from './bill-checks';
import { CloudflareAccountsAdminController, CloudflareAccountsAdminService } from './cloudflare-accounts';
import { CustomersController } from './customers';
import { DepositsController } from './deposits';
import { EventsController, AdminEventsController } from './events';
import { InboxController } from './inbox';
import {
  InventoryCategoriesController,
  InventoryItemsController,
  InventoryReportsController,
  InventoryCatalogController,
  BarcodeController,
} from './inventory';
import { ItemsController } from './items';
import { LabelDesignerSettingsController, LabelDesignerSettingsService } from './label-designer';
import { LoansController } from './loans';
import { MetalRatesController } from './metal-rates';
import { NotificationsController, PushDevicesController } from './notifications';
import {
  OAuthClientsService,
  OAuthConnectionsController,
  OAuthConsentController,
  OAuthController,
  OAuthWellKnownController,
} from './oauth';
import { OrdersController } from './orders';
import { PaymentsController, AdminPaymentsController, CouponAdminService } from './payments';
import { PosSessionsController, PosSessionPublicController, PosSessionLeaveController } from './pos';
import { PublicCatalogController } from './public-catalog';
import {
  PurchasesController,
  PurchasesService,
  VendorCatalogueController,
  VendorCatalogueService,
  VendorsController,
  VendorsService,
} from './purchasing';
import { SalesBillsController } from './sales-bills';
import { PublicInvitesController, ShopAccessService, ShopsController, ShopsService } from './shops';
import { SupportController } from './support';
import { TransactionsController } from './transactions';
import { TryOnController } from './try-on';
import { UsersController } from './users';
import { OtpChallengeService, VerificationController, VerificationService } from './verification';
import { WhatsAppController, WhatsAppWebhookController } from './whatsapp';

/** Controllers and extra providers of ApplicationModule. */
export const Controllers = [
  UsersController,
  AuthController,
  BillChecksController,
  BillChecksInternalController,
  CustomersController,
  LoansController,
  TransactionsController,
  ItemsController,
  LabelDesignerSettingsController,
  NotificationsController,
  SupportController,
  InventoryCategoriesController,
  InventoryItemsController,
  InventoryReportsController,
  InventoryCatalogController,
  BarcodeController,
  PosSessionPublicController,
  PosSessionLeaveController,
  PosSessionsController,
  SalesBillsController,
  MetalRatesController,
  SettingsApiController,
  PaymentsController,
  AdminPaymentsController,
  AdminEventsController,
  EventsController,
  TryOnController,
  DepositsController,
  OrdersController,
  PublicCatalogController,
  WhatsAppController,
  WhatsAppWebhookController,
  InboxController,
  PushDevicesController,
  VerificationController,
  CloudflareAccountsAdminController,
  ShopsController,
  PublicInvitesController,
  // OAuth 2.1 for the MCP server (ChatGPT plugin): discovery, authorize / token / register / revoke, consent.
  OAuthWellKnownController,
  OAuthController,
  OAuthConsentController,
  OAuthConnectionsController,
  // Vendors & purchases.
  VendorsController,
  VendorCatalogueController,
  PurchasesController,
];

export const Services = [
  JwtService,
  LabelDesignerSettingsService,
  OtpChallengeService,
  VerificationService,
  CouponAdminService,
  CloudflareAccountsAdminService,
  ShopAccessService,
  ShopsService,
  OAuthClientsService,
  VendorsService,
  VendorCatalogueService,
  PurchasesService,
  BillChecksService,
];
