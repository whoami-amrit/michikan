import { getEffectivePlan } from '@common/utils/plan';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { Plan, Prisma, User } from 'db';
import DodoPayments from 'dodopayments';
import {
  ICheckoutSessionResponse,
  ICreateCheckoutSessionDto,
  ICustomerPortalResponse,
} from 'shared';

import { PrismaService } from '@/infra/database/prisma.service';
import { DodoPaymentsService, IWebhookHeaders } from '@/infra/payments/dodo-payments.service';

type SubscriptionSnapshot = DodoPayments.Subscription & {
  past_due_ends_at?: string | null;
};

interface IResolveUserLookup {
  metadata?: DodoPayments.Metadata | null;
  subscriptionId?: string | null;
  customerId?: string | null;
  email?: string | null;
}

interface IWebhookContext {
  authoritativeSubscription?: SubscriptionSnapshot;
  disputeDetails?: DodoPayments.GetDispute;
  restoredSubscription?: SubscriptionSnapshot;
}

@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly dodoPayments: DodoPaymentsService,
  ) {}

  async createCheckoutSession(
    userId: number,
    dto: ICreateCheckoutSessionDto,
  ): Promise<ICheckoutSessionResponse> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    if (
      getEffectivePlan(user) === Plan.PRO &&
      Boolean(user.dodoSubscriptionId) &&
      user.dodoSubscriptionStatus === 'active' &&
      !user.cancelAtNextBillingDate
    ) {
      throw new ConflictException('You already have an active Pro subscription');
    }

    const productByPlan: Record<ICreateCheckoutSessionDto['plan'], string> = {
      pro: this.dodoPayments.getProProductId(),
    };
    const productId = productByPlan[dto.plan];

    const customer = user.dodoCustomerId
      ? { customer_id: user.dodoCustomerId }
      : { email: user.email, name: user.name };

    const returnUrl = `${this.dodoPayments.getAppUrl()}/user?checkout=return`;

    const checkoutUrl = await this.dodoPayments.createCheckoutSession({
      productId,
      customer,
      appUserId: user.id,
      returnUrl,
    });

    return { checkoutUrl };
  }

  async createCustomerPortalSession(userId: number): Promise<ICustomerPortalResponse> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    if (!user.dodoCustomerId) {
      throw new BadRequestException('No billing account found');
    }

    const portalUrl = await this.dodoPayments.createCustomerPortalSession(
      user.dodoCustomerId,
      `${this.dodoPayments.getAppUrl()}/user`,
    );

    return { portalUrl };
  }

  async handleWebhook(rawBody: string, headers: IWebhookHeaders): Promise<void> {
    let event: DodoPayments.UnwrapWebhookEvent;
    try {
      event = this.dodoPayments.unwrapWebhook(rawBody, headers);
    } catch (error) {
      if (error instanceof ServiceUnavailableException) {
        throw error;
      }
      throw new UnauthorizedException('Invalid webhook signature');
    }

    const context = await this.fetchWebhookContext(event);

    await this.prisma.$transaction(async (tx) => {
      const claim = await tx.billingWebhookEvent.createMany({
        data: [{ webhookId: headers['webhook-id'], eventType: event.type }],
        skipDuplicates: true,
      });

      if (claim.count === 0) {
        return;
      }

      await this.processWebhookInTransaction(tx, event, headers['webhook-id'], context);
    });
  }

  private async fetchWebhookContext(
    event: DodoPayments.UnwrapWebhookEvent,
  ): Promise<IWebhookContext> {
    if (
      event.type === 'subscription.paused' ||
      event.type === 'subscription.unpaused' ||
      event.type === 'subscription.plan_changed' ||
      event.type === 'subscription.updated'
    ) {
      const retrieved = await this.dodoPayments.retrieveSubscription(event.data.subscription_id);
      return {
        authoritativeSubscription: {
          ...retrieved,
          past_due_ends_at: event.data.past_due_ends_at ?? null,
        },
      };
    }

    if (
      event.type === 'dispute.opened' ||
      event.type === 'dispute.accepted' ||
      event.type === 'dispute.lost' ||
      event.type === 'dispute.expired' ||
      event.type === 'dispute.won' ||
      event.type === 'dispute.cancelled'
    ) {
      const disputeDetails = await this.dodoPayments.retrieveDispute(event.data.dispute_id);

      if (event.type !== 'dispute.won' && event.type !== 'dispute.cancelled') {
        return { disputeDetails };
      }

      const existingUser =
        (disputeDetails.customer.customer_id
          ? await this.prisma.user.findUnique({
              where: { dodoCustomerId: disputeDetails.customer.customer_id },
            })
          : null) ??
        (disputeDetails.customer.email
          ? await this.prisma.user.findUnique({
              where: { email: disputeDetails.customer.email },
            })
          : null);

      if (!existingUser?.dodoSubscriptionId) {
        return { disputeDetails };
      }

      const restoredSubscription = await this.dodoPayments.retrieveSubscription(
        existingUser.dodoSubscriptionId,
      );
      return { disputeDetails, restoredSubscription };
    }

    return {};
  }

  private async processWebhookInTransaction(
    tx: Prisma.TransactionClient,
    event: DodoPayments.UnwrapWebhookEvent,
    webhookId: string,
    context: IWebhookContext,
  ): Promise<void> {
    switch (event.type) {
      case 'subscription.active':
      case 'subscription.renewed':
      case 'subscription.past_due':
      case 'subscription.cancelled':
      case 'subscription.on_hold':
      case 'subscription.expired':
      case 'subscription.failed': {
        await this.handleSubscriptionWebhook(tx, event.data, webhookId, event.type);
        return;
      }
      case 'subscription.paused':
      case 'subscription.unpaused':
      case 'subscription.plan_changed':
      case 'subscription.updated': {
        if (context.authoritativeSubscription) {
          await this.handleSubscriptionWebhook(
            tx,
            context.authoritativeSubscription,
            webhookId,
            event.type,
          );
        }
        return;
      }
      case 'refund.succeeded': {
        const user = await this.resolveUserOrWarn(
          tx,
          {
            metadata: event.data.metadata,
            customerId: event.data.customer.customer_id,
            email: event.data.customer.email,
          },
          webhookId,
          event.type,
        );
        if (!user) {
          return;
        }
        if (!event.data.is_partial) {
          await this.revokeAccess(tx, user.id, event.data.customer.customer_id);
          return;
        }
        await this.linkCustomerIfMissing(tx, user, event.data.customer.customer_id);
        return;
      }
      case 'dispute.opened':
      case 'dispute.accepted':
      case 'dispute.lost':
      case 'dispute.expired': {
        const disputeDetails = context.disputeDetails;
        if (!disputeDetails) {
          return;
        }
        const user = await this.resolveUserOrWarn(
          tx,
          {
            metadata: disputeDetails.customer.metadata,
            customerId: disputeDetails.customer.customer_id,
            email: disputeDetails.customer.email,
          },
          webhookId,
          event.type,
        );
        if (!user) {
          return;
        }
        await this.revokeAccess(tx, user.id, disputeDetails.customer.customer_id);
        return;
      }
      case 'dispute.won':
      case 'dispute.cancelled': {
        const disputeDetails = context.disputeDetails;
        if (!disputeDetails) {
          return;
        }
        const user = await this.resolveUserOrWarn(
          tx,
          {
            metadata: disputeDetails.customer.metadata,
            customerId: disputeDetails.customer.customer_id,
            email: disputeDetails.customer.email,
          },
          webhookId,
          event.type,
        );
        if (!user) {
          return;
        }
        if (context.restoredSubscription) {
          await this.applySubscriptionSnapshot(tx, user, context.restoredSubscription);
          return;
        }
        await this.linkCustomerIfMissing(tx, user, disputeDetails.customer.customer_id);
        return;
      }
      case 'payment.succeeded': {
        const user = await this.resolveUserOrWarn(
          tx,
          {
            metadata: event.data.metadata,
            subscriptionId: event.data.subscription_id ?? undefined,
            customerId: event.data.customer.customer_id,
            email: event.data.customer.email,
          },
          webhookId,
          event.type,
        );
        if (!user) {
          return;
        }
        await this.linkCustomerIfMissing(tx, user, event.data.customer.customer_id);
        return;
      }
      default:
        return;
    }
  }

  private async handleSubscriptionWebhook(
    tx: Prisma.TransactionClient,
    snapshot: SubscriptionSnapshot,
    webhookId: string,
    eventType: string,
  ): Promise<void> {
    const user = await this.resolveUserOrWarn(
      tx,
      {
        metadata: snapshot.metadata,
        subscriptionId: snapshot.subscription_id,
        customerId: snapshot.customer.customer_id,
        email: snapshot.customer.email,
      },
      webhookId,
      eventType,
    );

    if (!user) {
      return;
    }

    await this.applySubscriptionSnapshot(tx, user, snapshot);
  }

  private async resolveUserOrWarn(
    tx: Prisma.TransactionClient,
    lookup: IResolveUserLookup,
    webhookId: string,
    eventType: string,
  ): Promise<User | null> {
    const user = await this.resolveUser(tx, lookup);
    if (!user) {
      this.logger.warn(`Unable to resolve user for webhook ${webhookId} (${eventType})`);
      return null;
    }

    return user;
  }

  private async resolveUser(
    tx: Prisma.TransactionClient,
    lookup: IResolveUserLookup,
  ): Promise<User | null> {
    const rawUserId = lookup.metadata?.app_user_id;
    if (typeof rawUserId === 'string' || typeof rawUserId === 'number') {
      const parsedUserId = Number(rawUserId);
      if (Number.isInteger(parsedUserId) && parsedUserId > 0) {
        const userById = await tx.user.findUnique({ where: { id: parsedUserId } });
        if (userById) {
          return userById;
        }
      }
    }

    if (lookup.subscriptionId) {
      const userBySubscription = await tx.user.findUnique({
        where: { dodoSubscriptionId: lookup.subscriptionId },
      });
      if (userBySubscription) {
        return userBySubscription;
      }
    }

    if (lookup.customerId) {
      const userByCustomer = await tx.user.findUnique({
        where: { dodoCustomerId: lookup.customerId },
      });
      if (userByCustomer) {
        return userByCustomer;
      }
    }

    if (lookup.email) {
      const userByEmail = await tx.user.findUnique({
        where: { email: lookup.email },
      });
      if (userByEmail) {
        return userByEmail;
      }
    }

    return null;
  }

  private async applySubscriptionSnapshot(
    tx: Prisma.TransactionClient,
    user: User,
    sub: SubscriptionSnapshot,
  ): Promise<void> {
    if (
      user.dodoSubscriptionId &&
      user.dodoSubscriptionId !== sub.subscription_id &&
      sub.status !== 'active' &&
      sub.status !== 'past_due'
    ) {
      await this.linkCustomerIfMissing(tx, user, sub.customer.customer_id);
      return;
    }

    switch (sub.status) {
      case 'active': {
        const isNewProUpgrade =
          getEffectivePlan(user) !== Plan.PRO && user.dodoSubscriptionId !== sub.subscription_id;
        await tx.user.update({
          where: { id: user.id },
          data: {
            plan: Plan.PRO,
            planExpiresAt:
              sub.cancel_at_next_billing_date && sub.next_billing_date
                ? new Date(sub.next_billing_date)
                : null,
            dodoCustomerId: sub.customer.customer_id,
            dodoSubscriptionId: sub.subscription_id,
            dodoSubscriptionStatus: 'active',
            cancelAtNextBillingDate: Boolean(sub.cancel_at_next_billing_date),
            ...(isNewProUpgrade ? { autoAnalyseResume: true } : {}),
          },
        });
        return;
      }
      case 'past_due': {
        await tx.user.update({
          where: { id: user.id },
          data: {
            plan: Plan.PRO,
            planExpiresAt: sub.past_due_ends_at ? new Date(sub.past_due_ends_at) : null,
            dodoCustomerId: sub.customer.customer_id,
            dodoSubscriptionId: sub.subscription_id,
            dodoSubscriptionStatus: 'past_due',
            cancelAtNextBillingDate: Boolean(sub.cancel_at_next_billing_date),
          },
        });
        return;
      }
      case 'cancelled': {
        const keepProUntilPeriodEnd =
          Boolean(sub.cancel_at_next_billing_date) &&
          Boolean(sub.next_billing_date) &&
          new Date(sub.next_billing_date) > new Date();

        await tx.user.update({
          where: { id: user.id },
          data: {
            plan: keepProUntilPeriodEnd ? Plan.PRO : Plan.FREE,
            planExpiresAt: keepProUntilPeriodEnd ? new Date(sub.next_billing_date) : null,
            cancelAtNextBillingDate: keepProUntilPeriodEnd,
            dodoCustomerId: sub.customer.customer_id,
            dodoSubscriptionId: sub.subscription_id,
            dodoSubscriptionStatus: 'cancelled',
          },
        });
        return;
      }
      case 'on_hold':
      case 'paused':
      case 'expired':
      case 'failed': {
        await tx.user.update({
          where: { id: user.id },
          data: {
            plan: Plan.FREE,
            planExpiresAt: null,
            dodoCustomerId: sub.customer.customer_id,
            dodoSubscriptionId: sub.subscription_id,
            dodoSubscriptionStatus: sub.status,
            cancelAtNextBillingDate: Boolean(sub.cancel_at_next_billing_date),
          },
        });
        return;
      }
      case 'pending': {
        await this.linkCustomerIfMissing(tx, user, sub.customer.customer_id);
        return;
      }
    }
  }

  private async linkCustomerIfMissing(
    tx: Prisma.TransactionClient,
    user: User,
    customerId: string,
  ): Promise<void> {
    if (!user.dodoCustomerId && customerId) {
      await tx.user.update({
        where: { id: user.id },
        data: { dodoCustomerId: customerId },
      });
    }
  }

  private async revokeAccess(
    tx: Prisma.TransactionClient,
    userId: number,
    customerId: string,
  ): Promise<void> {
    await tx.user.update({
      where: { id: userId },
      data: {
        plan: Plan.FREE,
        planExpiresAt: null,
        dodoCustomerId: customerId,
      },
    });
  }
}
