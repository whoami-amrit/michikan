import {
  BadRequestException,
  ConflictException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { Plan, User } from 'db';
import DodoPayments from 'dodopayments';

import type { PrismaService } from '@/infra/database/prisma.service';
import type { DodoPaymentsService, IWebhookHeaders } from '@/infra/payments/dodo-payments.service';

import { BillingService } from './billing.service';

const FIXED_NOW = new Date('2026-12-03T12:00:00.000Z');
const FUTURE_BILLING_DATE = '2027-01-03T12:00:00.000Z';
const PAST_DUE_ENDS_AT = '2026-12-10T12:00:00.000Z';

const DEFAULT_HEADERS: IWebhookHeaders = {
  'webhook-id': 'wh_msg_123',
  'webhook-signature': 'v1,sig_123',
  'webhook-timestamp': '1796299200',
};

function makeUserRecord(overrides: Partial<User> = {}): User {
  return {
    id: 1,
    email: 'alex@example.com',
    name: 'Alex Rivera',
    createdAt: FIXED_NOW,
    updatedAt: FIXED_NOW,
    plan: Plan.FREE,
    planExpiresAt: null,
    dodoCustomerId: null,
    dodoSubscriptionId: null,
    dodoSubscriptionStatus: null,
    cancelAtNextBillingDate: false,
    autoAnalyseResume: false,
    ...overrides,
  };
}

type SubscriptionWebhookData = DodoPayments.Subscription & {
  past_due_ends_at?: string | null;
  payment_id?: string | null;
};

function makeSubscriptionData(
  overrides: Partial<SubscriptionWebhookData> = {},
): SubscriptionWebhookData {
  return {
    addons: [],
    billing: { country: 'US' },
    billing_mode: 'normal',
    brand_id: 'brand_1',
    cancel_at_next_billing_date: false,
    created_at: FIXED_NOW.toISOString(),
    credit_entitlement_cart: [],
    currency: 'USD',
    customer: {
      customer_id: 'cus_123',
      email: 'alex@example.com',
      name: 'Alex Rivera',
    },
    has_payment_method: true,
    metadata: { app_user_id: '1' },
    meter_credit_entitlement_cart: [],
    meters: [],
    next_billing_date: FUTURE_BILLING_DATE,
    on_demand: false,
    payment_frequency_count: 1,
    payment_frequency_interval: 'Month',
    previous_billing_date: FIXED_NOW.toISOString(),
    product_id: 'pdt_pro_123',
    quantity: 1,
    recurring_pre_tax_amount: 1200,
    status: 'active',
    subscription_id: 'sub_123',
    subscription_period_count: 1,
    subscription_period_interval: 'Month',
    tax_inclusive: false,
    trial_period_days: 0,
    ...overrides,
  };
}

function makeRefundData(overrides: Partial<DodoPayments.Refund> = {}): DodoPayments.Refund {
  return {
    brand_id: 'brand_1',
    business_id: 'bus_1',
    created_at: FIXED_NOW.toISOString(),
    customer: {
      customer_id: 'cus_123',
      email: 'alex@example.com',
      name: 'Alex Rivera',
    },
    is_partial: false,
    metadata: { app_user_id: '1' },
    payment_id: 'pay_123',
    refund_id: 'ref_123',
    status: 'succeeded',
    ...overrides,
  };
}

function makeDisputeData(overrides: Partial<DodoPayments.Dispute> = {}): DodoPayments.Dispute {
  return {
    amount: '1200',
    business_id: 'bus_1',
    created_at: FIXED_NOW.toISOString(),
    currency: 'USD',
    dispute_id: 'dsp_123',
    dispute_stage: 'dispute',
    dispute_status: 'dispute_opened',
    payment_id: 'pay_123',
    ...overrides,
  };
}

function makeGetDisputeData(
  overrides: Partial<DodoPayments.GetDispute> = {},
): DodoPayments.GetDispute {
  return {
    amount: '1200',
    brand_id: 'brand_1',
    business_id: 'bus_1',
    created_at: FIXED_NOW.toISOString(),
    currency: 'USD',
    customer: {
      customer_id: 'cus_123',
      email: 'alex@example.com',
      name: 'Alex Rivera',
    },
    dispute_id: 'dsp_123',
    dispute_stage: 'dispute',
    dispute_status: 'dispute_opened',
    payment_id: 'pay_123',
    payment_provider: 'dodo',
    ...overrides,
  };
}

function makePaymentData(overrides: Partial<DodoPayments.Payment> = {}): DodoPayments.Payment {
  return {
    billing: { country: 'US' },
    brand_id: 'brand_1',
    business_id: 'bus_1',
    created_at: FIXED_NOW.toISOString(),
    currency: 'USD',
    customer: {
      customer_id: 'cus_123',
      email: 'alex@example.com',
      name: 'Alex Rivera',
    },
    digital_products_delivered: false,
    disputes: [],
    includes_usage: false,
    is_multi_subscription: false,
    is_update_payment_method: false,
    metadata: { app_user_id: '1' },
    payment_id: 'pay_123',
    payment_provider: 'dodo',
    refunds: [],
    retry_attempt: 0,
    service_periods: [],
    settlement_amount: 1200,
    settlement_currency: 'USD',
    subscription_ids: [],
    total_amount: 1200,
    subscription_id: null,
    ...overrides,
  };
}

function makeWebhookEvent(event: DodoPayments.UnwrapWebhookEvent): DodoPayments.UnwrapWebhookEvent {
  return event;
}

function asStub<T>(value: unknown): T {
  return value as T;
}

describe('BillingService', () => {
  let service: BillingService;

  let userFindUnique: jest.Mock;
  let txUserFindUnique: jest.Mock;
  let txUserUpdate: jest.Mock;
  let txWebhookCreateMany: jest.Mock;
  let prismaTransaction: jest.Mock;

  let getProProductId: jest.Mock;
  let getAppUrl: jest.Mock;
  let createCheckoutSession: jest.Mock;
  let createCustomerPortalSession: jest.Mock;
  let unwrapWebhook: jest.Mock;
  let retrieveSubscription: jest.Mock;
  let retrieveDispute: jest.Mock;

  let loggerWarnSpy: jest.SpiedFunction<Logger['warn']>;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(FIXED_NOW);

    userFindUnique = jest.fn();
    txUserFindUnique = jest.fn();
    txUserUpdate = jest.fn();
    txWebhookCreateMany = jest.fn().mockResolvedValue({ count: 1 });
    prismaTransaction = jest.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
      cb({
        user: {
          findUnique: txUserFindUnique,
          update: txUserUpdate,
        },
        billingWebhookEvent: {
          createMany: txWebhookCreateMany,
        },
      }),
    );

    const prismaMock = asStub<PrismaService>({
      user: {
        findUnique: userFindUnique,
      },
      $transaction: prismaTransaction,
    });

    getProProductId = jest.fn().mockReturnValue('pdt_pro_123');
    getAppUrl = jest.fn().mockReturnValue('https://app.michikan.dev');
    createCheckoutSession = jest.fn().mockResolvedValue('https://checkout.dodopayments.com/sess_1');
    createCustomerPortalSession = jest
      .fn()
      .mockResolvedValue('https://portal.dodopayments.com/sess_1');
    unwrapWebhook = jest.fn();
    retrieveSubscription = jest.fn();
    retrieveDispute = jest.fn();

    const dodoPaymentsMock = asStub<DodoPaymentsService>({
      getProProductId,
      getAppUrl,
      createCheckoutSession,
      createCustomerPortalSession,
      unwrapWebhook,
      retrieveSubscription,
      retrieveDispute,
    });

    loggerWarnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    service = new BillingService(prismaMock, dodoPaymentsMock);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  describe('createCheckoutSession', () => {
    it('throws NotFoundException when user does not exist', async () => {
      userFindUnique.mockResolvedValueOnce(null);

      await expect(service.createCheckoutSession(99, { plan: 'pro' })).rejects.toThrow(
        NotFoundException,
      );
      expect(createCheckoutSession).not.toHaveBeenCalled();
    });

    it('creates checkout session with email and name for new billing customer', async () => {
      userFindUnique.mockResolvedValueOnce(makeUserRecord());

      const result = await service.createCheckoutSession(1, { plan: 'pro' });

      expect(result).toEqual({ checkoutUrl: 'https://checkout.dodopayments.com/sess_1' });
      expect(createCheckoutSession).toHaveBeenCalledWith({
        productId: 'pdt_pro_123',
        customer: { email: 'alex@example.com', name: 'Alex Rivera' },
        appUserId: 1,
        returnUrl: 'https://app.michikan.dev/user?checkout=return',
      });
    });

    it('creates checkout session with customer_id for existing billing customer', async () => {
      userFindUnique.mockResolvedValueOnce(
        makeUserRecord({
          dodoCustomerId: 'cus_existing',
        }),
      );

      const result = await service.createCheckoutSession(1, { plan: 'pro' });

      expect(result).toEqual({ checkoutUrl: 'https://checkout.dodopayments.com/sess_1' });
      expect(createCheckoutSession).toHaveBeenCalledWith({
        productId: 'pdt_pro_123',
        customer: { customer_id: 'cus_existing' },
        appUserId: 1,
        returnUrl: 'https://app.michikan.dev/user?checkout=return',
      });
    });

    it('throws ConflictException when user already has an active non-cancelling Pro subscription', async () => {
      userFindUnique.mockResolvedValueOnce(
        makeUserRecord({
          plan: Plan.PRO,
          planExpiresAt: null,
          dodoCustomerId: 'cus_123',
          dodoSubscriptionId: 'sub_123',
          dodoSubscriptionStatus: 'active',
          cancelAtNextBillingDate: false,
        }),
      );

      await expect(service.createCheckoutSession(1, { plan: 'pro' })).rejects.toThrow(
        ConflictException,
      );
      expect(createCheckoutSession).not.toHaveBeenCalled();
    });

    it('allows checkout when Pro subscription is scheduled to cancel at next billing date', async () => {
      userFindUnique.mockResolvedValueOnce(
        makeUserRecord({
          plan: Plan.PRO,
          planExpiresAt: new Date(FUTURE_BILLING_DATE),
          dodoCustomerId: 'cus_123',
          dodoSubscriptionId: 'sub_123',
          dodoSubscriptionStatus: 'active',
          cancelAtNextBillingDate: true,
        }),
      );

      const result = await service.createCheckoutSession(1, { plan: 'pro' });

      expect(result).toEqual({ checkoutUrl: 'https://checkout.dodopayments.com/sess_1' });
      expect(createCheckoutSession).toHaveBeenCalledTimes(1);
    });
  });

  describe('createCustomerPortalSession', () => {
    it('throws NotFoundException when user does not exist', async () => {
      userFindUnique.mockResolvedValueOnce(null);

      await expect(service.createCustomerPortalSession(99)).rejects.toThrow(NotFoundException);
    });

    it('throws BadRequestException when user has no dodoCustomerId', async () => {
      userFindUnique.mockResolvedValueOnce(makeUserRecord({ dodoCustomerId: null }));

      await expect(service.createCustomerPortalSession(1)).rejects.toThrow(BadRequestException);
      expect(createCustomerPortalSession).not.toHaveBeenCalled();
    });

    it('returns portalUrl when user has a dodoCustomerId', async () => {
      userFindUnique.mockResolvedValueOnce(makeUserRecord({ dodoCustomerId: 'cus_123' }));

      const result = await service.createCustomerPortalSession(1);

      expect(result).toEqual({ portalUrl: 'https://portal.dodopayments.com/sess_1' });
      expect(createCustomerPortalSession).toHaveBeenCalledWith(
        'cus_123',
        'https://app.michikan.dev/user',
      );
    });
  });

  describe('handleWebhook', () => {
    it('throws UnauthorizedException and skips DB transaction on invalid webhook signature', async () => {
      unwrapWebhook.mockImplementationOnce(() => {
        throw new Error('Invalid signature');
      });

      await expect(service.handleWebhook('{}', DEFAULT_HEADERS)).rejects.toThrow(
        UnauthorizedException,
      );
      expect(prismaTransaction).not.toHaveBeenCalled();
    });

    it('rethrows ServiceUnavailableException when payments are not configured', async () => {
      unwrapWebhook.mockImplementationOnce(() => {
        throw new ServiceUnavailableException('Payments are not configured');
      });

      await expect(service.handleWebhook('{}', DEFAULT_HEADERS)).rejects.toThrow(
        ServiceUnavailableException,
      );
      expect(prismaTransaction).not.toHaveBeenCalled();
    });

    it('treats duplicate webhook-id as a no-op', async () => {
      unwrapWebhook.mockReturnValueOnce(
        makeWebhookEvent({
          business_id: 'bus_1',
          timestamp: FIXED_NOW.toISOString(),
          type: 'subscription.active',
          data: makeSubscriptionData(),
        }),
      );
      txWebhookCreateMany.mockResolvedValueOnce({ count: 0 });

      await service.handleWebhook('{}', DEFAULT_HEADERS);

      expect(txWebhookCreateMany).toHaveBeenCalledWith({
        data: [{ webhookId: 'wh_msg_123', eventType: 'subscription.active' }],
        skipDuplicates: true,
      });
      expect(txUserFindUnique).not.toHaveBeenCalled();
      expect(txUserUpdate).not.toHaveBeenCalled();
    });

    it('grants PRO and persists billing fields on subscription.active', async () => {
      const user = makeUserRecord();
      unwrapWebhook.mockReturnValueOnce(
        makeWebhookEvent({
          business_id: 'bus_1',
          timestamp: FIXED_NOW.toISOString(),
          type: 'subscription.active',
          data: makeSubscriptionData(),
        }),
      );
      txUserFindUnique.mockResolvedValueOnce(user);

      await service.handleWebhook('{}', DEFAULT_HEADERS);

      expect(txUserFindUnique).toHaveBeenCalledWith({ where: { id: 1 } });
      expect(txUserUpdate).toHaveBeenCalledWith({
        where: { id: 1 },
        data: {
          plan: Plan.PRO,
          planExpiresAt: null,
          dodoCustomerId: 'cus_123',
          dodoSubscriptionId: 'sub_123',
          dodoSubscriptionStatus: 'active',
          cancelAtNextBillingDate: false,
          autoAnalyseResume: true,
        },
      });
    });

    it('does not overwrite autoAnalyseResume on subscription.renewed for active Pro user with autoAnalyseResume false', async () => {
      const user = makeUserRecord({
        plan: Plan.PRO,
        dodoCustomerId: 'cus_123',
        dodoSubscriptionId: 'sub_123',
        dodoSubscriptionStatus: 'active',
        autoAnalyseResume: false,
      });
      unwrapWebhook.mockReturnValueOnce(
        makeWebhookEvent({
          business_id: 'bus_1',
          timestamp: FIXED_NOW.toISOString(),
          type: 'subscription.renewed',
          data: makeSubscriptionData({ status: 'active' }),
        }),
      );
      txUserFindUnique.mockResolvedValueOnce(user);

      await service.handleWebhook('{}', DEFAULT_HEADERS);

      expect(txUserUpdate).toHaveBeenCalledWith({
        where: { id: 1 },
        data: {
          plan: Plan.PRO,
          planExpiresAt: null,
          dodoCustomerId: 'cus_123',
          dodoSubscriptionId: 'sub_123',
          dodoSubscriptionStatus: 'active',
          cancelAtNextBillingDate: false,
        },
      });
    });

    it('does not overwrite autoAnalyseResume on subscription.unpaused for same subscription_id with autoAnalyseResume false', async () => {
      const user = makeUserRecord({
        plan: Plan.FREE,
        dodoCustomerId: 'cus_123',
        dodoSubscriptionId: 'sub_123',
        dodoSubscriptionStatus: 'paused',
        autoAnalyseResume: false,
      });
      unwrapWebhook.mockReturnValueOnce(
        makeWebhookEvent({
          business_id: 'bus_1',
          timestamp: FIXED_NOW.toISOString(),
          type: 'subscription.unpaused',
          data: makeSubscriptionData({ status: 'paused' }),
        }),
      );
      retrieveSubscription.mockResolvedValueOnce(makeSubscriptionData({ status: 'active' }));
      txUserFindUnique.mockResolvedValueOnce(user);

      await service.handleWebhook('{}', DEFAULT_HEADERS);

      expect(txUserUpdate).toHaveBeenCalledWith({
        where: { id: 1 },
        data: {
          plan: Plan.PRO,
          planExpiresAt: null,
          dodoCustomerId: 'cus_123',
          dodoSubscriptionId: 'sub_123',
          dodoSubscriptionStatus: 'active',
          cancelAtNextBillingDate: false,
        },
      });
    });

    it('sets autoAnalyseResume to true when re-subscribing with a new subscription_id after expiring back to Free', async () => {
      const user = makeUserRecord({
        plan: Plan.FREE,
        dodoCustomerId: 'cus_123',
        dodoSubscriptionId: 'sub_old',
        dodoSubscriptionStatus: 'expired',
        autoAnalyseResume: false,
      });
      unwrapWebhook.mockReturnValueOnce(
        makeWebhookEvent({
          business_id: 'bus_1',
          timestamp: FIXED_NOW.toISOString(),
          type: 'subscription.active',
          data: makeSubscriptionData({ subscription_id: 'sub_new', status: 'active' }),
        }),
      );
      txUserFindUnique.mockResolvedValueOnce(user);

      await service.handleWebhook('{}', DEFAULT_HEADERS);

      expect(txUserUpdate).toHaveBeenCalledWith({
        where: { id: 1 },
        data: {
          plan: Plan.PRO,
          planExpiresAt: null,
          dodoCustomerId: 'cus_123',
          dodoSubscriptionId: 'sub_new',
          dodoSubscriptionStatus: 'active',
          cancelAtNextBillingDate: false,
          autoAnalyseResume: true,
        },
      });
    });

    it('maintains PRO on subscription.renewed', async () => {
      const user = makeUserRecord({
        plan: Plan.PRO,
        dodoCustomerId: 'cus_123',
        dodoSubscriptionId: 'sub_123',
        dodoSubscriptionStatus: 'active',
      });
      unwrapWebhook.mockReturnValueOnce(
        makeWebhookEvent({
          business_id: 'bus_1',
          timestamp: FIXED_NOW.toISOString(),
          type: 'subscription.renewed',
          data: makeSubscriptionData({ status: 'active' }),
        }),
      );
      txUserFindUnique.mockResolvedValueOnce(user);

      await service.handleWebhook('{}', DEFAULT_HEADERS);

      expect(txUserUpdate).toHaveBeenCalledWith({
        where: { id: 1 },
        data: {
          plan: Plan.PRO,
          planExpiresAt: null,
          dodoCustomerId: 'cus_123',
          dodoSubscriptionId: 'sub_123',
          dodoSubscriptionStatus: 'active',
          cancelAtNextBillingDate: false,
        },
      });
    });

    it('maintains PRO with grace-period planExpiresAt on subscription.past_due', async () => {
      const user = makeUserRecord({
        plan: Plan.PRO,
        dodoCustomerId: 'cus_123',
        dodoSubscriptionId: 'sub_123',
        dodoSubscriptionStatus: 'active',
      });
      unwrapWebhook.mockReturnValueOnce(
        makeWebhookEvent({
          business_id: 'bus_1',
          timestamp: FIXED_NOW.toISOString(),
          type: 'subscription.past_due',
          data: makeSubscriptionData({
            status: 'past_due',
            past_due_ends_at: PAST_DUE_ENDS_AT,
          }),
        }),
      );
      txUserFindUnique.mockResolvedValueOnce(user);

      await service.handleWebhook('{}', DEFAULT_HEADERS);

      expect(txUserUpdate).toHaveBeenCalledWith({
        where: { id: 1 },
        data: {
          plan: Plan.PRO,
          planExpiresAt: new Date(PAST_DUE_ENDS_AT),
          dodoCustomerId: 'cus_123',
          dodoSubscriptionId: 'sub_123',
          dodoSubscriptionStatus: 'past_due',
          cancelAtNextBillingDate: false,
        },
      });
    });

    it('revokes to FREE immediately on immediate subscription.cancelled', async () => {
      const user = makeUserRecord({
        plan: Plan.PRO,
        dodoCustomerId: 'cus_123',
        dodoSubscriptionId: 'sub_123',
        dodoSubscriptionStatus: 'active',
      });
      unwrapWebhook.mockReturnValueOnce(
        makeWebhookEvent({
          business_id: 'bus_1',
          timestamp: FIXED_NOW.toISOString(),
          type: 'subscription.cancelled',
          data: makeSubscriptionData({
            status: 'cancelled',
            cancel_at_next_billing_date: false,
          }),
        }),
      );
      txUserFindUnique.mockResolvedValueOnce(user);

      await service.handleWebhook('{}', DEFAULT_HEADERS);

      expect(txUserUpdate).toHaveBeenCalledWith({
        where: { id: 1 },
        data: {
          plan: Plan.FREE,
          planExpiresAt: null,
          cancelAtNextBillingDate: false,
          dodoCustomerId: 'cus_123',
          dodoSubscriptionId: 'sub_123',
          dodoSubscriptionStatus: 'cancelled',
        },
      });
    });

    it('keeps PRO until future next_billing_date on subscription.cancelled at period end', async () => {
      const user = makeUserRecord({
        plan: Plan.PRO,
        dodoCustomerId: 'cus_123',
        dodoSubscriptionId: 'sub_123',
        dodoSubscriptionStatus: 'active',
      });
      unwrapWebhook.mockReturnValueOnce(
        makeWebhookEvent({
          business_id: 'bus_1',
          timestamp: FIXED_NOW.toISOString(),
          type: 'subscription.cancelled',
          data: makeSubscriptionData({
            status: 'cancelled',
            cancel_at_next_billing_date: true,
            next_billing_date: FUTURE_BILLING_DATE,
          }),
        }),
      );
      txUserFindUnique.mockResolvedValueOnce(user);

      await service.handleWebhook('{}', DEFAULT_HEADERS);

      expect(txUserUpdate).toHaveBeenCalledWith({
        where: { id: 1 },
        data: {
          plan: Plan.PRO,
          planExpiresAt: new Date(FUTURE_BILLING_DATE),
          cancelAtNextBillingDate: true,
          dodoCustomerId: 'cus_123',
          dodoSubscriptionId: 'sub_123',
          dodoSubscriptionStatus: 'cancelled',
        },
      });
    });

    it('revokes to FREE and sets on_hold status on subscription.on_hold', async () => {
      const user = makeUserRecord({
        plan: Plan.PRO,
        dodoCustomerId: 'cus_123',
        dodoSubscriptionId: 'sub_123',
        dodoSubscriptionStatus: 'active',
      });
      unwrapWebhook.mockReturnValueOnce(
        makeWebhookEvent({
          business_id: 'bus_1',
          timestamp: FIXED_NOW.toISOString(),
          type: 'subscription.on_hold',
          data: makeSubscriptionData({ status: 'on_hold' }),
        }),
      );
      txUserFindUnique.mockResolvedValueOnce(user);

      await service.handleWebhook('{}', DEFAULT_HEADERS);

      expect(txUserUpdate).toHaveBeenCalledWith({
        where: { id: 1 },
        data: {
          plan: Plan.FREE,
          planExpiresAt: null,
          dodoCustomerId: 'cus_123',
          dodoSubscriptionId: 'sub_123',
          dodoSubscriptionStatus: 'on_hold',
          cancelAtNextBillingDate: false,
        },
      });
    });

    it('calls retrieveSubscription before DB tx and applies paused status on subscription.paused', async () => {
      const callOrder: string[] = [];
      const user = makeUserRecord({
        plan: Plan.PRO,
        dodoCustomerId: 'cus_123',
        dodoSubscriptionId: 'sub_123',
        dodoSubscriptionStatus: 'active',
      });
      unwrapWebhook.mockReturnValueOnce(
        makeWebhookEvent({
          business_id: 'bus_1',
          timestamp: FIXED_NOW.toISOString(),
          type: 'subscription.paused',
          data: makeSubscriptionData({ status: 'active' }),
        }),
      );
      retrieveSubscription.mockImplementationOnce(() => {
        callOrder.push('retrieveSubscription');
        return Promise.resolve(makeSubscriptionData({ status: 'paused' }));
      });
      prismaTransaction.mockImplementationOnce(async (cb: (tx: unknown) => Promise<unknown>) => {
        callOrder.push('prismaTransaction');
        return cb({
          user: { findUnique: txUserFindUnique, update: txUserUpdate },
          billingWebhookEvent: { createMany: txWebhookCreateMany },
        });
      });
      txUserFindUnique.mockResolvedValueOnce(user);

      await service.handleWebhook('{}', DEFAULT_HEADERS);

      expect(callOrder).toEqual(['retrieveSubscription', 'prismaTransaction']);
      expect(retrieveSubscription).toHaveBeenCalledWith('sub_123');
      expect(txUserUpdate).toHaveBeenCalledWith({
        where: { id: 1 },
        data: {
          plan: Plan.FREE,
          planExpiresAt: null,
          dodoCustomerId: 'cus_123',
          dodoSubscriptionId: 'sub_123',
          dodoSubscriptionStatus: 'paused',
          cancelAtNextBillingDate: false,
        },
      });
    });

    it('calls retrieveSubscription before DB tx and restores PRO on subscription.unpaused', async () => {
      const callOrder: string[] = [];
      const user = makeUserRecord({
        plan: Plan.FREE,
        dodoCustomerId: 'cus_123',
        dodoSubscriptionId: 'sub_123',
        dodoSubscriptionStatus: 'paused',
      });
      unwrapWebhook.mockReturnValueOnce(
        makeWebhookEvent({
          business_id: 'bus_1',
          timestamp: FIXED_NOW.toISOString(),
          type: 'subscription.unpaused',
          data: makeSubscriptionData({ status: 'paused' }),
        }),
      );
      retrieveSubscription.mockImplementationOnce(() => {
        callOrder.push('retrieveSubscription');
        return Promise.resolve(makeSubscriptionData({ status: 'active' }));
      });
      prismaTransaction.mockImplementationOnce(async (cb: (tx: unknown) => Promise<unknown>) => {
        callOrder.push('prismaTransaction');
        return cb({
          user: { findUnique: txUserFindUnique, update: txUserUpdate },
          billingWebhookEvent: { createMany: txWebhookCreateMany },
        });
      });
      txUserFindUnique.mockResolvedValueOnce(user);

      await service.handleWebhook('{}', DEFAULT_HEADERS);

      expect(callOrder).toEqual(['retrieveSubscription', 'prismaTransaction']);
      expect(retrieveSubscription).toHaveBeenCalledWith('sub_123');
      expect(txUserUpdate).toHaveBeenCalledWith({
        where: { id: 1 },
        data: {
          plan: Plan.PRO,
          planExpiresAt: null,
          dodoCustomerId: 'cus_123',
          dodoSubscriptionId: 'sub_123',
          dodoSubscriptionStatus: 'active',
          cancelAtNextBillingDate: false,
        },
      });
    });

    it('revokes to FREE and sets expired status on subscription.expired', async () => {
      const user = makeUserRecord({
        plan: Plan.PRO,
        dodoCustomerId: 'cus_123',
        dodoSubscriptionId: 'sub_123',
        dodoSubscriptionStatus: 'active',
      });
      unwrapWebhook.mockReturnValueOnce(
        makeWebhookEvent({
          business_id: 'bus_1',
          timestamp: FIXED_NOW.toISOString(),
          type: 'subscription.expired',
          data: makeSubscriptionData({ status: 'expired' }),
        }),
      );
      txUserFindUnique.mockResolvedValueOnce(user);

      await service.handleWebhook('{}', DEFAULT_HEADERS);

      expect(txUserUpdate).toHaveBeenCalledWith({
        where: { id: 1 },
        data: {
          plan: Plan.FREE,
          planExpiresAt: null,
          dodoCustomerId: 'cus_123',
          dodoSubscriptionId: 'sub_123',
          dodoSubscriptionStatus: 'expired',
          cancelAtNextBillingDate: false,
        },
      });
    });

    it('does not revoke newer active subscription when stale subscription expires or cancels', async () => {
      const user = makeUserRecord({
        plan: Plan.PRO,
        dodoCustomerId: 'cus_123',
        dodoSubscriptionId: 'sub_new',
        dodoSubscriptionStatus: 'active',
      });
      unwrapWebhook.mockReturnValueOnce(
        makeWebhookEvent({
          business_id: 'bus_1',
          timestamp: FIXED_NOW.toISOString(),
          type: 'subscription.cancelled',
          data: makeSubscriptionData({
            subscription_id: 'sub_old',
            status: 'cancelled',
          }),
        }),
      );
      txUserFindUnique.mockResolvedValueOnce(user);

      await service.handleWebhook('{}', DEFAULT_HEADERS);

      expect(txUserUpdate).not.toHaveBeenCalled();
    });

    it('revokes to FREE on full refund.succeeded', async () => {
      const user = makeUserRecord({
        plan: Plan.PRO,
        planExpiresAt: new Date(FUTURE_BILLING_DATE),
        dodoCustomerId: 'cus_123',
        dodoSubscriptionId: 'sub_123',
      });
      unwrapWebhook.mockReturnValueOnce(
        makeWebhookEvent({
          business_id: 'bus_1',
          timestamp: FIXED_NOW.toISOString(),
          type: 'refund.succeeded',
          data: makeRefundData({ is_partial: false }),
        }),
      );
      txUserFindUnique.mockResolvedValueOnce(user);

      await service.handleWebhook('{}', DEFAULT_HEADERS);

      expect(txUserUpdate).toHaveBeenCalledWith({
        where: { id: 1 },
        data: {
          plan: Plan.FREE,
          planExpiresAt: null,
          dodoCustomerId: 'cus_123',
        },
      });
    });

    it('keeps PRO on partial refund.succeeded', async () => {
      const user = makeUserRecord({
        plan: Plan.PRO,
        dodoCustomerId: 'cus_123',
        dodoSubscriptionId: 'sub_123',
      });
      unwrapWebhook.mockReturnValueOnce(
        makeWebhookEvent({
          business_id: 'bus_1',
          timestamp: FIXED_NOW.toISOString(),
          type: 'refund.succeeded',
          data: makeRefundData({ is_partial: true }),
        }),
      );
      txUserFindUnique.mockResolvedValueOnce(user);

      await service.handleWebhook('{}', DEFAULT_HEADERS);

      expect(txUserUpdate).not.toHaveBeenCalled();
    });

    it('calls retrieveDispute before tx and revokes to FREE on dispute.opened', async () => {
      const callOrder: string[] = [];
      const user = makeUserRecord({
        plan: Plan.PRO,
        dodoCustomerId: 'cus_123',
        dodoSubscriptionId: 'sub_123',
        dodoSubscriptionStatus: 'active',
      });
      unwrapWebhook.mockReturnValueOnce(
        makeWebhookEvent({
          business_id: 'bus_1',
          timestamp: FIXED_NOW.toISOString(),
          type: 'dispute.opened',
          data: makeDisputeData(),
        }),
      );
      retrieveDispute.mockImplementationOnce(() => {
        callOrder.push('retrieveDispute');
        return Promise.resolve(makeGetDisputeData());
      });
      prismaTransaction.mockImplementationOnce(async (cb: (tx: unknown) => Promise<unknown>) => {
        callOrder.push('prismaTransaction');
        return cb({
          user: { findUnique: txUserFindUnique, update: txUserUpdate },
          billingWebhookEvent: { createMany: txWebhookCreateMany },
        });
      });
      txUserFindUnique.mockResolvedValueOnce(user);

      await service.handleWebhook('{}', DEFAULT_HEADERS);

      expect(callOrder).toEqual(['retrieveDispute', 'prismaTransaction']);
      expect(retrieveDispute).toHaveBeenCalledWith('dsp_123');
      expect(txUserUpdate).toHaveBeenCalledWith({
        where: { id: 1 },
        data: {
          plan: Plan.FREE,
          planExpiresAt: null,
          dodoCustomerId: 'cus_123',
        },
      });
    });

    it('calls retrieveDispute and retrieveSubscription before tx and restores PRO on dispute.won', async () => {
      const callOrder: string[] = [];
      const user = makeUserRecord({
        plan: Plan.FREE,
        dodoCustomerId: 'cus_123',
        dodoSubscriptionId: 'sub_123',
        dodoSubscriptionStatus: 'active',
      });
      unwrapWebhook.mockReturnValueOnce(
        makeWebhookEvent({
          business_id: 'bus_1',
          timestamp: FIXED_NOW.toISOString(),
          type: 'dispute.won',
          data: makeDisputeData({ dispute_status: 'dispute_won' }),
        }),
      );
      retrieveDispute.mockImplementationOnce(() => {
        callOrder.push('retrieveDispute');
        return Promise.resolve(makeGetDisputeData({ dispute_status: 'dispute_won' }));
      });
      userFindUnique.mockResolvedValueOnce(user);
      retrieveSubscription.mockImplementationOnce(() => {
        callOrder.push('retrieveSubscription');
        return Promise.resolve(makeSubscriptionData({ status: 'active' }));
      });
      prismaTransaction.mockImplementationOnce(async (cb: (tx: unknown) => Promise<unknown>) => {
        callOrder.push('prismaTransaction');
        return cb({
          user: { findUnique: txUserFindUnique, update: txUserUpdate },
          billingWebhookEvent: { createMany: txWebhookCreateMany },
        });
      });
      txUserFindUnique.mockResolvedValueOnce(user);

      await service.handleWebhook('{}', DEFAULT_HEADERS);

      expect(callOrder).toEqual(['retrieveDispute', 'retrieveSubscription', 'prismaTransaction']);
      expect(retrieveDispute).toHaveBeenCalledWith('dsp_123');
      expect(retrieveSubscription).toHaveBeenCalledWith('sub_123');
      expect(txUserUpdate).toHaveBeenCalledWith({
        where: { id: 1 },
        data: {
          plan: Plan.PRO,
          planExpiresAt: null,
          dodoCustomerId: 'cus_123',
          dodoSubscriptionId: 'sub_123',
          dodoSubscriptionStatus: 'active',
          cancelAtNextBillingDate: false,
        },
      });
    });

    it('links dodoCustomerId without granting PRO on payment.succeeded when customer id is unset', async () => {
      const user = makeUserRecord({
        plan: Plan.FREE,
        dodoCustomerId: null,
      });
      unwrapWebhook.mockReturnValueOnce(
        makeWebhookEvent({
          business_id: 'bus_1',
          timestamp: FIXED_NOW.toISOString(),
          type: 'payment.succeeded',
          data: makePaymentData(),
        }),
      );
      txUserFindUnique.mockResolvedValueOnce(user);

      await service.handleWebhook('{}', DEFAULT_HEADERS);

      expect(txUserUpdate).toHaveBeenCalledWith({
        where: { id: 1 },
        data: {
          dodoCustomerId: 'cus_123',
        },
      });
    });

    it('logs warning without throwing when webhook user cannot be resolved', async () => {
      unwrapWebhook.mockReturnValueOnce(
        makeWebhookEvent({
          business_id: 'bus_1',
          timestamp: FIXED_NOW.toISOString(),
          type: 'payment.succeeded',
          data: makePaymentData({ metadata: {} }),
        }),
      );
      txUserFindUnique.mockResolvedValue(null);

      await expect(service.handleWebhook('{}', DEFAULT_HEADERS)).resolves.toBeUndefined();

      expect(loggerWarnSpy).toHaveBeenCalledTimes(1);
      expect(txUserUpdate).not.toHaveBeenCalled();
    });

    it('sets planExpiresAt when subscription.active has cancel_at_next_billing_date true', async () => {
      const user = makeUserRecord();
      unwrapWebhook.mockReturnValueOnce(
        makeWebhookEvent({
          business_id: 'bus_1',
          timestamp: FIXED_NOW.toISOString(),
          type: 'subscription.active',
          data: makeSubscriptionData({
            status: 'active',
            cancel_at_next_billing_date: true,
            next_billing_date: FUTURE_BILLING_DATE,
          }),
        }),
      );
      txUserFindUnique.mockResolvedValueOnce(user);

      await service.handleWebhook('{}', DEFAULT_HEADERS);

      expect(txUserUpdate).toHaveBeenCalledWith({
        where: { id: 1 },
        data: {
          plan: Plan.PRO,
          planExpiresAt: new Date(FUTURE_BILLING_DATE),
          dodoCustomerId: 'cus_123',
          dodoSubscriptionId: 'sub_123',
          dodoSubscriptionStatus: 'active',
          cancelAtNextBillingDate: true,
          autoAnalyseResume: true,
        },
      });
    });

    it('revokes to FREE when subscription.cancelled has cancel_at_next_billing_date true and past next_billing_date', async () => {
      const user = makeUserRecord({
        plan: Plan.PRO,
        dodoCustomerId: 'cus_123',
        dodoSubscriptionId: 'sub_123',
        dodoSubscriptionStatus: 'active',
      });
      unwrapWebhook.mockReturnValueOnce(
        makeWebhookEvent({
          business_id: 'bus_1',
          timestamp: FIXED_NOW.toISOString(),
          type: 'subscription.cancelled',
          data: makeSubscriptionData({
            status: 'cancelled',
            cancel_at_next_billing_date: true,
            next_billing_date: '2026-12-01T00:00:00.000Z',
          }),
        }),
      );
      txUserFindUnique.mockResolvedValueOnce(user);

      await service.handleWebhook('{}', DEFAULT_HEADERS);

      expect(txUserUpdate).toHaveBeenCalledWith({
        where: { id: 1 },
        data: {
          plan: Plan.FREE,
          planExpiresAt: null,
          cancelAtNextBillingDate: false,
          dodoCustomerId: 'cus_123',
          dodoSubscriptionId: 'sub_123',
          dodoSubscriptionStatus: 'cancelled',
        },
      });
    });

    it('calls retrieveSubscription before tx on subscription.updated', async () => {
      const callOrder: string[] = [];
      const user = makeUserRecord({
        plan: Plan.PRO,
        dodoCustomerId: 'cus_123',
        dodoSubscriptionId: 'sub_123',
        dodoSubscriptionStatus: 'active',
      });
      unwrapWebhook.mockReturnValueOnce(
        makeWebhookEvent({
          business_id: 'bus_1',
          timestamp: FIXED_NOW.toISOString(),
          type: 'subscription.updated',
          data: makeSubscriptionData({ status: 'active' }),
        }),
      );
      retrieveSubscription.mockImplementationOnce(() => {
        callOrder.push('retrieveSubscription');
        return Promise.resolve(
          makeSubscriptionData({
            status: 'active',
            cancel_at_next_billing_date: true,
            next_billing_date: FUTURE_BILLING_DATE,
          }),
        );
      });
      prismaTransaction.mockImplementationOnce(async (cb: (tx: unknown) => Promise<unknown>) => {
        callOrder.push('prismaTransaction');
        return cb({
          user: { findUnique: txUserFindUnique, update: txUserUpdate },
          billingWebhookEvent: { createMany: txWebhookCreateMany },
        });
      });
      txUserFindUnique.mockResolvedValueOnce(user);

      await service.handleWebhook('{}', DEFAULT_HEADERS);

      expect(callOrder).toEqual(['retrieveSubscription', 'prismaTransaction']);
      expect(txUserUpdate).toHaveBeenCalledWith({
        where: { id: 1 },
        data: {
          plan: Plan.PRO,
          planExpiresAt: new Date(FUTURE_BILLING_DATE),
          dodoCustomerId: 'cus_123',
          dodoSubscriptionId: 'sub_123',
          dodoSubscriptionStatus: 'active',
          cancelAtNextBillingDate: true,
        },
      });
    });

    it('revokes to FREE and sets failed status on subscription.failed', async () => {
      const user = makeUserRecord({
        plan: Plan.PRO,
        dodoCustomerId: 'cus_123',
        dodoSubscriptionId: 'sub_123',
        dodoSubscriptionStatus: 'active',
      });
      unwrapWebhook.mockReturnValueOnce(
        makeWebhookEvent({
          business_id: 'bus_1',
          timestamp: FIXED_NOW.toISOString(),
          type: 'subscription.failed',
          data: makeSubscriptionData({ status: 'failed' }),
        }),
      );
      txUserFindUnique.mockResolvedValueOnce(user);

      await service.handleWebhook('{}', DEFAULT_HEADERS);

      expect(txUserUpdate).toHaveBeenCalledWith({
        where: { id: 1 },
        data: {
          plan: Plan.FREE,
          planExpiresAt: null,
          dodoCustomerId: 'cus_123',
          dodoSubscriptionId: 'sub_123',
          dodoSubscriptionStatus: 'failed',
          cancelAtNextBillingDate: false,
        },
      });
    });

    it('resolves user in priority order subscriptionId -> customerId -> email when metadata is absent', async () => {
      const user = makeUserRecord();
      unwrapWebhook.mockReturnValueOnce(
        makeWebhookEvent({
          business_id: 'bus_1',
          timestamp: FIXED_NOW.toISOString(),
          type: 'subscription.active',
          data: makeSubscriptionData({ metadata: {} }),
        }),
      );
      txUserFindUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(user);

      await service.handleWebhook('{}', DEFAULT_HEADERS);

      expect(txUserFindUnique).toHaveBeenNthCalledWith(1, {
        where: { dodoSubscriptionId: 'sub_123' },
      });
      expect(txUserFindUnique).toHaveBeenNthCalledWith(2, {
        where: { dodoCustomerId: 'cus_123' },
      });
      expect(txUserFindUnique).toHaveBeenNthCalledWith(3, {
        where: { email: 'alex@example.com' },
      });
      expect(txUserUpdate).toHaveBeenCalledTimes(1);
    });

    it('falls back to email lookup during dispute.won when dodoCustomerId lookup returns null', async () => {
      const user = makeUserRecord({
        plan: Plan.FREE,
        dodoCustomerId: null,
        dodoSubscriptionId: 'sub_123',
      });
      unwrapWebhook.mockReturnValueOnce(
        makeWebhookEvent({
          business_id: 'bus_1',
          timestamp: FIXED_NOW.toISOString(),
          type: 'dispute.won',
          data: makeDisputeData({ dispute_status: 'dispute_won' }),
        }),
      );
      retrieveDispute.mockResolvedValueOnce(makeGetDisputeData({ dispute_status: 'dispute_won' }));
      userFindUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(user);
      retrieveSubscription.mockResolvedValueOnce(makeSubscriptionData({ status: 'active' }));
      txUserFindUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(user);

      await service.handleWebhook('{}', DEFAULT_HEADERS);

      expect(userFindUnique).toHaveBeenNthCalledWith(1, {
        where: { dodoCustomerId: 'cus_123' },
      });
      expect(userFindUnique).toHaveBeenNthCalledWith(2, {
        where: { email: 'alex@example.com' },
      });
      expect(retrieveSubscription).toHaveBeenCalledWith('sub_123');
      expect(txUserUpdate).toHaveBeenCalledWith({
        where: { id: 1 },
        data: {
          plan: Plan.PRO,
          planExpiresAt: null,
          dodoCustomerId: 'cus_123',
          dodoSubscriptionId: 'sub_123',
          dodoSubscriptionStatus: 'active',
          cancelAtNextBillingDate: false,
        },
      });
    });
  });
});
