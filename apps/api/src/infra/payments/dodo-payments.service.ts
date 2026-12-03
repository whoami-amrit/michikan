import paymentsConfig from '@config/payments.config';
import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import DodoPayments from 'dodopayments';

export interface IWebhookHeaders {
  'webhook-id': string;
  'webhook-signature': string;
  'webhook-timestamp': string;
}

export interface ICreateCheckoutSessionParams {
  productId: string;
  customer: { customer_id: string } | { email: string; name: string };
  appUserId: number;
  returnUrl: string;
}

@Injectable()
export class DodoPaymentsService {
  private readonly client: DodoPayments | null;

  constructor(
    @Inject(paymentsConfig.KEY)
    private readonly config: ConfigType<typeof paymentsConfig>,
  ) {
    this.client = config.apiKey
      ? new DodoPayments({
          bearerToken: config.apiKey,
          webhookKey: config.webhookKey || undefined,
          environment: config.environment,
        })
      : null;
  }

  private getClient(): DodoPayments {
    if (!this.client) {
      throw new ServiceUnavailableException('Payments are not configured');
    }

    return this.client;
  }

  getProProductId(): string {
    return this.config.proProductId;
  }

  getAppUrl(): string {
    return this.config.appUrl;
  }

  async createCheckoutSession(params: ICreateCheckoutSessionParams): Promise<string> {
    const session = await this.getClient().checkoutSessions.create({
      product_cart: [{ product_id: params.productId, quantity: 1 }],
      customer: params.customer,
      metadata: { app_user_id: String(params.appUserId) },
      return_url: params.returnUrl,
      feature_flags: { allow_discount_code: true },
    });

    if (!session.checkout_url) {
      throw new ServiceUnavailableException('Checkout URL was not returned');
    }

    return session.checkout_url;
  }

  async createCustomerPortalSession(customerId: string, returnUrl: string): Promise<string> {
    const session = await this.getClient().customers.customerPortal.create(customerId, {
      return_url: returnUrl,
    });

    return session.link;
  }

  unwrapWebhook(rawBody: string, headers: IWebhookHeaders): DodoPayments.UnwrapWebhookEvent {
    if (!this.config.webhookKey || !this.client) {
      throw new ServiceUnavailableException('Payments are not configured');
    }

    return this.client.webhooks.unwrap(rawBody, {
      headers: {
        'webhook-id': headers['webhook-id'],
        'webhook-signature': headers['webhook-signature'],
        'webhook-timestamp': headers['webhook-timestamp'],
      },
    });
  }

  retrieveSubscription(subscriptionId: string): Promise<DodoPayments.Subscription> {
    return this.getClient().subscriptions.retrieve(subscriptionId);
  }

  retrieveDispute(disputeId: string): Promise<DodoPayments.GetDispute> {
    return this.getClient().disputes.retrieve(disputeId);
  }
}
