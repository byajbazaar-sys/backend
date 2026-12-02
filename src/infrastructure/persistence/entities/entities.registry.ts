import { ApiAccessTokenEntity } from './api-access-token.entity';
import { ApiConfigurationEntity } from './api-configuration.entity';
import { BillLogEntity } from './bill-log.entity';
import { BillCheckEntity } from './bill-check.entity';
import { CloudflareAccountEntity } from './cloudflare-account.entity';
import { CouponRedemptionEntity } from './coupon-redemption.entity';
import { CouponEntity } from './coupon.entity';
import { CustomerEntity } from './customer.entity';
import { DepositAccountEntity } from './deposit-account.entity';
import { DepositReceiptEntity } from './deposit-receipt.entity';
import { DepositTransactionEntity } from './deposit-transaction.entity';
import { DueEntity } from './due.entity';
import { InboxConversationEntity } from './inbox-conversation.entity';
import { InboxMessageEntity } from './inbox-message.entity';
import { InboxSettingsEntity } from './inbox-settings.entity';
import { InventoryCategoryEntity } from './inventory-category.entity';
import { InventoryItemEntity } from './inventory-item.entity';
import { ItemEntity } from './item.entity';
import { JewelleryEventEntity } from './jewellery-event.entity';
import { LabelDesignerSettingsEntity } from './label-designer-settings.entity';
import { LoanItemEntity } from './loan-item.entity';
import { LoanEntity } from './loan.entity';
import { MetalRateEntity } from './metal-rate.entity';
import { NotificationEntity } from './notification.entity';
import { OAuthAuthorizationCodeEntity } from './oauth-authorization-code.entity';
import { OAuthClientEntity } from './oauth-client.entity';
import { OAuthGrantEntity } from './oauth-grant.entity';
import { OAuthTokenEntity } from './oauth-token.entity';
import { OrderActivityEntity } from './order-activity.entity';
import { OrderAttachmentEntity } from './order-attachment.entity';
import { OrderEntity } from './order.entity';
import { PaymentEventEntity } from './payment-event.entity';
import { PaymentOrderEntity } from './payment-order.entity';
import { PaymentEntity } from './payment.entity';
import { PlanEntity } from './plan.entity';
import { PosSessionEntity } from './pos-session.entity';
import { PurchaseLineEntity } from './purchase-line.entity';
import { PurchasePaymentEntity } from './purchase-payment.entity';
import { PurchaseReceiptEntity } from './purchase-receipt.entity';
import { PurchaseEntity } from './purchase.entity';
import { PushDeviceEntity } from './push-device.entity';
import { RefundEntity } from './refund.entity';
import { SalesBillItemEntity } from './sales-bill-item.entity';
import { SalesBillEntity } from './sales-bill.entity';
import { SeedEntity } from './seed.entity';
import { SubscriptionEntity } from './subscription.entity';
import { ShopInviteEntity } from './shop-invite.entity';
import { ShopMembershipEntity } from './shop-membership.entity';
import { SupportRequestEntity } from './support-request.entity';
import { TransactionLogEntity } from './transaction-log.entity';
import { TransactionEntity } from './transaction.entity';
import { TryOnAssetEntity } from './try-on-asset.entity';
import { UserEntity } from './user.entity';
import { VendorCatalogueEntryEntity } from './vendor-catalogue-entry.entity';
import { VendorCatalogueRateEntity } from './vendor-catalogue-rate.entity';
import { VendorEntity } from './vendor.entity';
import { WebSocketConnectionEntity } from './websocket-connection.entity';
import { WhatsAppBusinessConnectionEntity } from './whatsapp-business-connection.entity';
import { WhatsAppConversationWindowEntity } from './whatsapp-conversation-window.entity';
import { WhatsAppMessageEntity } from './whatsapp-message.entity';

/** Every TypeORM entity of the main database. */
export const ENTITIES = [
  UserEntity,
  CustomerEntity,
  LoanEntity,
  LoanItemEntity,
  ItemEntity,
  TransactionEntity,
  DueEntity,
  NotificationEntity,
  SeedEntity,
  SupportRequestEntity,
  ShopMembershipEntity,
  ShopInviteEntity,
  InventoryCategoryEntity,
  InventoryItemEntity,
  PosSessionEntity,
  WebSocketConnectionEntity,
  SalesBillEntity,
  BillLogEntity,
  BillCheckEntity,
  SalesBillItemEntity,
  MetalRateEntity,
  ApiConfigurationEntity,
  ApiAccessTokenEntity,
  CouponEntity,
  SubscriptionEntity,
  PaymentOrderEntity,
  PaymentEntity,
  PaymentEventEntity,
  CouponRedemptionEntity,
  RefundEntity,
  PlanEntity,
  JewelleryEventEntity,
  LabelDesignerSettingsEntity,
  TryOnAssetEntity,
  CloudflareAccountEntity,
  DepositAccountEntity,
  DepositTransactionEntity,
  DepositReceiptEntity,
  OrderEntity,
  OrderActivityEntity,
  OrderAttachmentEntity,
  TransactionLogEntity,
  WhatsAppBusinessConnectionEntity,
  WhatsAppConversationWindowEntity,
  WhatsAppMessageEntity,
  InboxSettingsEntity,
  InboxConversationEntity,
  InboxMessageEntity,
  PushDeviceEntity,
  OAuthClientEntity,
  OAuthGrantEntity,
  OAuthAuthorizationCodeEntity,
  OAuthTokenEntity,
  // Vendors & purchases.
  VendorEntity,
  VendorCatalogueEntryEntity,
  VendorCatalogueRateEntity,
  PurchaseEntity,
  PurchaseLineEntity,
  PurchaseReceiptEntity,
  PurchasePaymentEntity,
];
