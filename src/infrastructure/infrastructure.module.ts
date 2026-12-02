import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getRepositoryToken, TypeOrmModule } from '@nestjs/typeorm';
import { AES_ENCRYPT_SERVICE, IDbOptions } from '@shared-libs';

import {
  AIOptions,
  AivotTryOnOptions,
  CloudflareTryOnOptions,
  AivotService,
  CloudflareTryOnService,
  CloudflareAccountPool,
  TryOnOrchestratorService,
} from './ai';
import { ResendOptions, ResendService } from './resend';
import { StartMessagingOptions, StartMessagingService } from './startmessaging';
import {
  WEBSOCKET_MESSAGE_SERVICE,
  CUSTOMERS_REPOSITORY,
  DUES_REPOSITORY,
  EMAIL_SERVICE,
  SMS_OTP_SENDER,
  FileStorageOptions,
  GOOGLE_OAUTH_SERVICE,
  GoogleOAuthOptions,
  ITEMS_REPOSITORY,
  LOAN_ITEMS_REPOSITORY,
  LOANS_REPOSITORY,
  NOTIFICATIONS_REPOSITORY,
  SUPPORT_REQUESTS_REPOSITORY,
  SHOP_MEMBERSHIPS_REPOSITORY,
  SHOP_INVITES_REPOSITORY,
  TRANSACTIONS_REPOSITORY,
  USERS_FILE_STORAGE,
  USERS_REPOSITORY,
  INVENTORY_CATEGORIES_REPOSITORY,
  INVENTORY_ITEMS_REPOSITORY,
  POS_SESSIONS_REPOSITORY,
  WEBSOCKET_CONNECTIONS_REPOSITORY,
  SALES_BILLS_REPOSITORY,
  INVENTORY_ITEM_SALES_REPOSITORY,
  METAL_RATES_REPOSITORY,
  API_CONFIGURATION_REPOSITORY,
  API_ACCESS_TOKEN_REPOSITORY,
  SUBSCRIPTIONS_REPOSITORY,
  PAYMENT_ORDERS_REPOSITORY,
  PAYMENTS_REPOSITORY,
  PAYMENT_EVENTS_REPOSITORY,
  COUPONS_REPOSITORY,
  COUPON_REDEMPTIONS_REPOSITORY,
  REFUNDS_REPOSITORY,
  PLANS_REPOSITORY,
  JEWELLERY_EVENTS_REPOSITORY,
  LABEL_DESIGNER_SETTINGS_REPOSITORY,
  TRY_ON_ASSETS_REPOSITORY,
  CLOUDFLARE_ACCOUNTS_REPOSITORY,
  CLOUDFLARE_ACCOUNT_POOL,
  DEPOSITS_REPOSITORY,
  ORDERS_REPOSITORY,
  WHATSAPP_BUSINESS_CONNECTIONS_REPOSITORY,
  WHATSAPP_CONVERSATION_WINDOWS_REPOSITORY,
  INBOX_SETTINGS_REPOSITORY,
  INBOX_CONVERSATIONS_REPOSITORY,
  INBOX_MESSAGES_REPOSITORY,
  PUSH_DEVICES_REPOSITORY,
  PUSH_NOTIFICATION_SERVICE,
  META_GRAPH_CLIENT,
  RazorpayOptions,
  MetaWhatsAppOptions,
  TRY_ON_AI_SERVICE,
  TRY_ON_ORCHESTRATOR,
  PRODUCT_IMAGE_AI_SERVICE,
  REDIS_SERVICE,
  CACHE_SERVICE,
  UNIT_OF_WORK,
  APP_INTEGRITY_SERVICE,
  AppIntegrityOptions,
  WebAppOptions,
  FaceCompareOptions,
  FACE_EMBEDDING_SERVICE,
  FACE_VECTOR_INDEX,
  ASYNC_FUNCTION_INVOKER,
  OAUTH_CLIENTS_REPOSITORY,
  OAUTH_GRANTS_REPOSITORY,
  OAUTH_CODES_REPOSITORY,
  OAUTH_TOKENS_REPOSITORY,
  OAUTH_CLIENT_METADATA_FETCHER,
  VENDORS_REPOSITORY,
  VENDOR_CATALOGUE_REPOSITORY,
  PURCHASES_REPOSITORY,
  VENDOR_STOCK_PORT,
  BILL_CHECKS_REPOSITORY,
  BILL_CHECKS_VENDOR_REPOSITORY,
  BILL_CHECKS_PURCHASE_REPOSITORY,
} from '../application';
import { BillCheckEntity, PurchaseEntity, VendorEntity } from './persistence/entities';
import { AppIntegrityService } from './app-integrity';
import { LambdaFunctionInvoker } from './aws-lambda';
import { CRON_SERVICES } from './cron';
import { AESEncrypt, AESEncryptOptions } from './crypto';
import { InsightFaceClient, QdrantClient } from './face-compare';
import { GoogleOAuthService } from './google-oauth';
import { MetaGraphClient } from './meta';
import { CimdClientMetadataFetcher } from './oauth';
import {
  UnitOfWork,
  CustomersRepository,
  DuesRepository,
  ItemsRepository,
  LoanItemsRepository,
  LoansRepository,
  NotificationsRepository,
  SupportRequestsRepository,
  ShopMembershipsRepository,
  ShopInvitesRepository,
  TransactionsRepository,
  TransactionLogsRepository,
  UsersRepository,
  InventoryCategoriesRepository,
  InventoryItemsRepository,
  PosSessionsRepository,
  WebSocketConnectionsRepository,
  SalesBillsRepository,
  BillLogsRepository,
  MetalRatesRepository,
  ApiConfigurationRepository,
  ApiAccessTokenRepository,
  SubscriptionsRepository,
  PaymentOrdersRepository,
  PaymentsRepository,
  PaymentEventsRepository,
  CouponsRepository,
  CouponRedemptionsRepository,
  RefundsRepository,
  PlansRepository,
  JewelleryEventsRepository,
  LabelDesignerSettingsRepository,
  TryOnAssetsRepository,
  CloudflareAccountsRepository,
  DepositsRepository,
  OrdersRepository,
  WhatsAppBusinessConnectionsRepository,
  WhatsAppConversationWindowsRepository,
  WhatsAppMessagesRepository,
  InboxSettingsRepository,
  InboxConversationsRepository,
  InboxMessagesRepository,
  PushDevicesRepository,
  OAuthClientsRepository,
  OAuthGrantsRepository,
  OAuthCodesRepository,
  OAuthTokensRepository,
  VendorsRepository,
  VendorCatalogueRepository,
  PurchasesRepository,
  generateDataSourceOptions,
  ENTITIES,
  SEEDS,
} from './persistence';
import { VendorInventoryStockAdapter } from './purchasing';
import { ExpoPushNotificationService } from './push';
import { RedisOptions, RedisService, RedisCacheService } from './redis';
import { FileStorageMock, UsersFileStorage } from './s3';
import { WebSocketMessageService } from './websocket';

@Global()
@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const dbConfig = configService.get<IDbOptions>('database');
        if (!dbConfig?.host) {
          throw new Error(
            'Database configuration is missing. Please set DB_HOST, DB_PORT, DB_USER, DB_PASS, DB_NAME environment variables.',
          );
        }
        return generateDataSourceOptions(dbConfig);
      },
    }),
    TypeOrmModule.forFeature([...ENTITIES]),
  ],
  providers: [
    ...SEEDS,
    ...CRON_SERVICES,
    {
      provide: UNIT_OF_WORK,
      useClass: UnitOfWork,
    },
    {
      provide: USERS_REPOSITORY,
      useClass: UsersRepository,
    },
    {
      provide: CUSTOMERS_REPOSITORY,
      useClass: CustomersRepository,
    },
    {
      provide: LOANS_REPOSITORY,
      useClass: LoansRepository,
    },
    {
      provide: LOAN_ITEMS_REPOSITORY,
      useClass: LoanItemsRepository,
    },
    {
      provide: ITEMS_REPOSITORY,
      useClass: ItemsRepository,
    },
    {
      provide: TRANSACTIONS_REPOSITORY,
      useClass: TransactionsRepository,
    },
    // Main-database bill_logs / transaction_logs. The repository tokens are provided by LogsModule (src/logs), which
    // uses these as its fallback store until a stream has moved to the logs database.
    TransactionLogsRepository,
    {
      provide: DUES_REPOSITORY,
      useClass: DuesRepository,
    },
    {
      provide: NOTIFICATIONS_REPOSITORY,
      useClass: NotificationsRepository,
    },
    {
      provide: SUPPORT_REQUESTS_REPOSITORY,
      useClass: SupportRequestsRepository,
    },
    {
      provide: SHOP_MEMBERSHIPS_REPOSITORY,
      useClass: ShopMembershipsRepository,
    },
    {
      provide: SHOP_INVITES_REPOSITORY,
      useClass: ShopInvitesRepository,
    },
    {
      provide: INVENTORY_CATEGORIES_REPOSITORY,
      useClass: InventoryCategoriesRepository,
    },
    {
      provide: INVENTORY_ITEMS_REPOSITORY,
      useClass: InventoryItemsRepository,
    },
    {
      provide: POS_SESSIONS_REPOSITORY,
      useClass: PosSessionsRepository,
    },
    {
      provide: WEBSOCKET_CONNECTIONS_REPOSITORY,
      useClass: WebSocketConnectionsRepository,
    },
    {
      provide: SALES_BILLS_REPOSITORY,
      useClass: SalesBillsRepository,
    },
    { provide: INVENTORY_ITEM_SALES_REPOSITORY, useExisting: SALES_BILLS_REPOSITORY },
    BillLogsRepository,
    {
      provide: METAL_RATES_REPOSITORY,
      useClass: MetalRatesRepository,
    },
    {
      provide: API_CONFIGURATION_REPOSITORY,
      useClass: ApiConfigurationRepository,
    },
    {
      provide: API_ACCESS_TOKEN_REPOSITORY,
      useClass: ApiAccessTokenRepository,
    },
    // OAuth 2.1 for the MCP server (ChatGPT plugin).
    { provide: OAUTH_CLIENTS_REPOSITORY, useClass: OAuthClientsRepository },
    { provide: OAUTH_GRANTS_REPOSITORY, useClass: OAuthGrantsRepository },
    { provide: OAUTH_CODES_REPOSITORY, useClass: OAuthCodesRepository },
    { provide: OAUTH_TOKENS_REPOSITORY, useClass: OAuthTokensRepository },
    { provide: OAUTH_CLIENT_METADATA_FETCHER, useClass: CimdClientMetadataFetcher },
    // Vendors & purchases (separate from inventory; VENDOR_STOCK_PORT is its only bridge to stock).
    { provide: VENDORS_REPOSITORY, useClass: VendorsRepository },
    { provide: VENDOR_CATALOGUE_REPOSITORY, useClass: VendorCatalogueRepository },
    { provide: PURCHASES_REPOSITORY, useClass: PurchasesRepository },
    { provide: VENDOR_STOCK_PORT, useClass: VendorInventoryStockAdapter },
    { provide: BILL_CHECKS_REPOSITORY, useExisting: getRepositoryToken(BillCheckEntity) },
    { provide: BILL_CHECKS_VENDOR_REPOSITORY, useExisting: getRepositoryToken(VendorEntity) },
    { provide: BILL_CHECKS_PURCHASE_REPOSITORY, useExisting: getRepositoryToken(PurchaseEntity) },
    {
      provide: SUBSCRIPTIONS_REPOSITORY,
      useClass: SubscriptionsRepository,
    },
    {
      provide: PAYMENT_ORDERS_REPOSITORY,
      useClass: PaymentOrdersRepository,
    },
    {
      provide: PAYMENTS_REPOSITORY,
      useClass: PaymentsRepository,
    },
    {
      provide: PAYMENT_EVENTS_REPOSITORY,
      useClass: PaymentEventsRepository,
    },
    {
      provide: COUPONS_REPOSITORY,
      useClass: CouponsRepository,
    },
    {
      provide: COUPON_REDEMPTIONS_REPOSITORY,
      useClass: CouponRedemptionsRepository,
    },
    {
      provide: REFUNDS_REPOSITORY,
      useClass: RefundsRepository,
    },
    {
      provide: PLANS_REPOSITORY,
      useClass: PlansRepository,
    },
    {
      provide: JEWELLERY_EVENTS_REPOSITORY,
      useClass: JewelleryEventsRepository,
    },
    {
      provide: LABEL_DESIGNER_SETTINGS_REPOSITORY,
      useClass: LabelDesignerSettingsRepository,
    },
    {
      provide: TRY_ON_ASSETS_REPOSITORY,
      useClass: TryOnAssetsRepository,
    },
    {
      provide: DEPOSITS_REPOSITORY,
      useClass: DepositsRepository,
    },
    {
      provide: ORDERS_REPOSITORY,
      useClass: OrdersRepository,
    },
    {
      provide: WHATSAPP_BUSINESS_CONNECTIONS_REPOSITORY,
      useClass: WhatsAppBusinessConnectionsRepository,
    },
    {
      provide: WHATSAPP_CONVERSATION_WINDOWS_REPOSITORY,
      useClass: WhatsAppConversationWindowsRepository,
    },
    { provide: INBOX_SETTINGS_REPOSITORY, useClass: InboxSettingsRepository },
    { provide: INBOX_CONVERSATIONS_REPOSITORY, useClass: InboxConversationsRepository },
    { provide: INBOX_MESSAGES_REPOSITORY, useClass: InboxMessagesRepository },
    { provide: PUSH_DEVICES_REPOSITORY, useClass: PushDevicesRepository },
    { provide: PUSH_NOTIFICATION_SERVICE, useClass: ExpoPushNotificationService },
    // Main-database whatsapp_messages; WHATSAPP_MESSAGES_REPOSITORY is provided by LogsModule (src/logs).
    WhatsAppMessagesRepository,
    {
      provide: WEBSOCKET_MESSAGE_SERVICE,
      useClass: WebSocketMessageService,
    },
    { provide: ASYNC_FUNCTION_INVOKER, useClass: LambdaFunctionInvoker },
    {
      provide: AES_ENCRYPT_SERVICE,
      useClass: AESEncrypt,
    },
    {
      provide: AESEncryptOptions,
      inject: [ConfigService],
      useFactory: (configService: ConfigService) =>
        new AESEncryptOptions(configService.get('aes').key, configService.get('aes').algorithm),
    },
    {
      provide: FileStorageOptions,
      inject: [ConfigService],
      useFactory: (configService: ConfigService) =>
        new FileStorageOptions(
          configService.get('fileStorage').accessKeyId,
          configService.get('fileStorage').secretAccessKey,
          configService.get('fileStorage').bucket,
          configService.get('fileStorage').region,
          configService.get('fileStorage').endpoint,
          configService.get('fileStorage').imageCdnUrl,
        ),
    },
    {
      provide: AIOptions,
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => configService.get('ai'),
    },
    {
      provide: AivotTryOnOptions,
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => configService.get('aivotTryOn'),
    },
    {
      provide: CloudflareTryOnOptions,
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => configService.get('cloudflareTryOn'),
    },
    {
      provide: FaceCompareOptions,
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => configService.get('faceCompare'),
    },
    InsightFaceClient,
    QdrantClient,
    { provide: FACE_EMBEDDING_SERVICE, useExisting: InsightFaceClient },
    { provide: FACE_VECTOR_INDEX, useExisting: QdrantClient },
    {
      provide: GoogleOAuthOptions,
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        const googleOAuth = configService.get('googleOAuth');
        return new GoogleOAuthOptions(
          googleOAuth.clientId,
          googleOAuth.clientSecret,
          googleOAuth.redirectUri,
          googleOAuth.additionalClientIds,
        );
      },
    },
    {
      provide: RazorpayOptions,
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => configService.get('razorpay'),
    },
    {
      provide: MetaWhatsAppOptions,
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => configService.get('metaWhatsApp'),
    },
    {
      provide: META_GRAPH_CLIENT,
      useClass: MetaGraphClient,
    },
    {
      provide: AppIntegrityOptions,
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => configService.get('appIntegrity'),
    },
    {
      provide: APP_INTEGRITY_SERVICE,
      useClass: AppIntegrityService,
    },
    {
      provide: USERS_FILE_STORAGE,
      useClass: process.env.MOCK_STORAGE ? FileStorageMock : UsersFileStorage,
    },
    { provide: CLOUDFLARE_ACCOUNTS_REPOSITORY, useClass: CloudflareAccountsRepository },
    CloudflareAccountPool,
    { provide: CLOUDFLARE_ACCOUNT_POOL, useExisting: CloudflareAccountPool },
    CloudflareTryOnService,
    AivotService,
    TryOnOrchestratorService,
    {
      provide: TRY_ON_ORCHESTRATOR,
      useExisting: TryOnOrchestratorService,
    },
    {
      provide: PRODUCT_IMAGE_AI_SERVICE,
      useExisting: CloudflareTryOnService,
    },
    {
      provide: TRY_ON_AI_SERVICE,
      inject: [AIOptions, AivotService, CloudflareTryOnService],
      useFactory: (options: AIOptions, aivot: AivotService, cloudflare: CloudflareTryOnService) => {
        if (options.tryOnProvider === 'aivot') return aivot;
        return cloudflare;
      },
    },
    {
      provide: ResendOptions,
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => configService.get('resend'),
    },
    ResendService,
    {
      provide: StartMessagingOptions,
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => configService.get('startMessaging'),
    },
    StartMessagingService,
    {
      provide: SMS_OTP_SENDER,
      useExisting: StartMessagingService,
    },
    {
      provide: WebAppOptions,
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => configService.get('webApp'),
    },
    {
      provide: EMAIL_SERVICE,
      useExisting: ResendService,
    },
    {
      provide: GOOGLE_OAUTH_SERVICE,
      useClass: GoogleOAuthService,
    },
    {
      provide: RedisOptions,
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => configService.get('redis'),
    },
    RedisService,
    {
      provide: REDIS_SERVICE,
      useExisting: RedisService,
    },
    RedisCacheService,
    {
      provide: CACHE_SERVICE,
      useExisting: RedisCacheService,
    },
  ],
  exports: [
    BILL_CHECKS_REPOSITORY,
    BILL_CHECKS_VENDOR_REPOSITORY,
    BILL_CHECKS_PURCHASE_REPOSITORY,
    UNIT_OF_WORK,
    USERS_REPOSITORY,
    CUSTOMERS_REPOSITORY,
    LOANS_REPOSITORY,
    LOAN_ITEMS_REPOSITORY,
    ITEMS_REPOSITORY,
    AES_ENCRYPT_SERVICE,
    USERS_FILE_STORAGE,
    TRY_ON_AI_SERVICE,
    TRY_ON_ORCHESTRATOR,
    PRODUCT_IMAGE_AI_SERVICE,
    TRANSACTIONS_REPOSITORY,
    DUES_REPOSITORY,
    NOTIFICATIONS_REPOSITORY,
    SUPPORT_REQUESTS_REPOSITORY,
    SHOP_MEMBERSHIPS_REPOSITORY,
    SHOP_INVITES_REPOSITORY,
    INVENTORY_CATEGORIES_REPOSITORY,
    INVENTORY_ITEMS_REPOSITORY,
    POS_SESSIONS_REPOSITORY,
    WEBSOCKET_CONNECTIONS_REPOSITORY,
    SALES_BILLS_REPOSITORY,
    INVENTORY_ITEM_SALES_REPOSITORY,
    BillLogsRepository,
    METAL_RATES_REPOSITORY,
    API_CONFIGURATION_REPOSITORY,
    API_ACCESS_TOKEN_REPOSITORY,
    OAUTH_CLIENTS_REPOSITORY,
    OAUTH_GRANTS_REPOSITORY,
    OAUTH_CODES_REPOSITORY,
    OAUTH_TOKENS_REPOSITORY,
    OAUTH_CLIENT_METADATA_FETCHER,
    VENDORS_REPOSITORY,
    VENDOR_CATALOGUE_REPOSITORY,
    PURCHASES_REPOSITORY,
    VENDOR_STOCK_PORT,
    SUBSCRIPTIONS_REPOSITORY,
    PAYMENT_ORDERS_REPOSITORY,
    PAYMENTS_REPOSITORY,
    PAYMENT_EVENTS_REPOSITORY,
    COUPONS_REPOSITORY,
    PLANS_REPOSITORY,
    JEWELLERY_EVENTS_REPOSITORY,
    TRY_ON_ASSETS_REPOSITORY,
    CLOUDFLARE_ACCOUNTS_REPOSITORY,
    CLOUDFLARE_ACCOUNT_POOL,
    DEPOSITS_REPOSITORY,
    ORDERS_REPOSITORY,
    WHATSAPP_BUSINESS_CONNECTIONS_REPOSITORY,
    WHATSAPP_CONVERSATION_WINDOWS_REPOSITORY,
    WhatsAppMessagesRepository,
    INBOX_SETTINGS_REPOSITORY,
    INBOX_CONVERSATIONS_REPOSITORY,
    INBOX_MESSAGES_REPOSITORY,
    PUSH_DEVICES_REPOSITORY,
    PUSH_NOTIFICATION_SERVICE,
    LABEL_DESIGNER_SETTINGS_REPOSITORY,
    META_GRAPH_CLIENT,
    COUPON_REDEMPTIONS_REPOSITORY,
    REFUNDS_REPOSITORY,
    WEBSOCKET_MESSAGE_SERVICE,
    TransactionLogsRepository,
    EMAIL_SERVICE,
    SMS_OTP_SENDER,
    GOOGLE_OAUTH_SERVICE,
    APP_INTEGRITY_SERVICE,
    REDIS_SERVICE,
    CACHE_SERVICE,
    RedisOptions,
    FileStorageOptions,
    WebAppOptions,
    GoogleOAuthOptions,
    AppIntegrityOptions,
    RazorpayOptions,
    MetaWhatsAppOptions,
    FaceCompareOptions,
    InsightFaceClient,
    QdrantClient,
    FACE_EMBEDDING_SERVICE,
    FACE_VECTOR_INDEX,
    ASYNC_FUNCTION_INVOKER,
    ...SEEDS,
    ...CRON_SERVICES,
  ],
})
export class InfrastructureModule {}
