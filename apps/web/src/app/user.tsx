import {
  CrownIcon,
  ExternalLinkIcon,
  PauseCircleIcon,
  TriangleAlertIcon,
} from '@hugeicons/core-free-icons';
import { Plan } from 'db';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { IAiUsageResponse, IUserResponse, UpdateUserSchema } from 'shared';
import useSWR, { mutate } from 'swr';

import AppHeader from '@/components/app-header';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Field, FieldError, FieldLabel } from '@/components/ui/field';
import { Icon } from '@/components/ui/icon';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { toast } from '@/components/ui/toast';
import { useBreadcrumbs } from '@/hooks/use-breadcrumbs';
import { openBillingPortal, startProCheckout } from '@/lib/billing';
import { useUserContext } from '@/lib/contexts/user/hook';
import { api, CURRENT_USER_KEY, getErrorToastContent } from '@/lib/utils';

const AI_USAGE_KEY = '/users/me/ai-usage';
const CHECKOUT_POLL_INTERVAL_MS = 2000;
const MAX_CHECKOUT_POLL_ATTEMPTS = 10;

const formatDateTime = (iso: string) => new Date(iso).toLocaleString();

const getPlanDescription = (user: IUserResponse) => {
  if (user.plan !== Plan.PRO) {
    return 'Upgrade to Pro ($5 USD/month, recurring monthly + applicable taxes) for 100 daily AI runs.';
  }

  if (user.subscriptionStatus === 'past_due') {
    return 'Pro plan ($5/mo) — 100 daily AI runs.';
  }

  if (user.cancelAtNextBillingDate && user.planExpiresAt) {
    return `Cancels on ${formatDateTime(user.planExpiresAt)}. You keep Pro access until then.`;
  }

  if (user.planExpiresAt) {
    return `Pro until ${formatDateTime(user.planExpiresAt)}.`;
  }

  return 'Pro plan ($5/mo) — 100 daily AI runs.';
};

const hasPlanStatusAlert = (user: IUserResponse) =>
  (user.plan === Plan.FREE &&
    (user.subscriptionStatus === 'on_hold' || user.subscriptionStatus === 'paused')) ||
  (user.plan === Plan.PRO && user.subscriptionStatus === 'past_due');

function PlanStatusAlert({ user }: { user: IUserResponse }) {
  if (user.plan === Plan.FREE && user.subscriptionStatus === 'on_hold') {
    return (
      <Alert variant="warning">
        <Icon icon={TriangleAlertIcon} />
        <AlertTitle>Subscription on hold</AlertTitle>
        <AlertDescription>
          Your latest payment could not be processed. Update your payment method in Manage billing
          to restore Pro access.
        </AlertDescription>
      </Alert>
    );
  }

  if (user.plan === Plan.FREE && user.subscriptionStatus === 'paused') {
    return (
      <Alert>
        <Icon icon={PauseCircleIcon} />
        <AlertTitle>Subscription paused</AlertTitle>
        <AlertDescription>
          Your Pro subscription is paused. You can resume it anytime in Manage billing.
        </AlertDescription>
      </Alert>
    );
  }

  if (user.plan === Plan.PRO && user.subscriptionStatus === 'past_due') {
    return (
      <Alert variant="warning">
        <Icon icon={TriangleAlertIcon} />
        <AlertTitle>Payment past due</AlertTitle>
        <AlertDescription>
          {user.planExpiresAt
            ? `Your payment is past due. Update your payment method in Manage billing before ${formatDateTime(user.planExpiresAt)} to keep Pro access.`
            : 'Your payment is past due. Update your payment method in Manage billing to keep Pro access.'}
        </AlertDescription>
      </Alert>
    );
  }

  return null;
}

const runBillingAction = async (
  action: () => Promise<void>,
  setLoading: (loading: boolean) => void,
) => {
  setLoading(true);

  try {
    await action();
  } catch (error) {
    toast.add({ type: 'error', ...getErrorToastContent(error) });
  } finally {
    setLoading(false);
  }
};

function ProfileCard() {
  const user = useUserContext();
  const [draftName, setDraftName] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  if (!user) {
    return null;
  }

  const name = draftName ?? user.name;
  const trimmedName = name.trim();
  const parsed = UpdateUserSchema.safeParse({ name: trimmedName });
  const validationError =
    trimmedName.length === 0
      ? 'Name is required'
      : parsed.success
        ? null
        : (parsed.error.issues[0]?.message ?? 'Invalid name');
  const isUnchanged = trimmedName === user.name;
  const isDirty = draftName !== null && name !== user.name;
  const showValidationError = isDirty && validationError !== null;
  const canSave = !isSaving && !isUnchanged && validationError === null;

  const handleSave = async () => {
    if (!canSave || !parsed.success || !parsed.data.name) {
      return;
    }

    const nextName = parsed.data.name;
    setIsSaving(true);

    try {
      await api.patch(CURRENT_USER_KEY, { json: { name: nextName } });
      await mutate<IUserResponse>(CURRENT_USER_KEY, { ...user, name: nextName }, false);
      setDraftName(null);
      toast.add({ type: 'success', title: 'Name updated' });
    } catch (error) {
      toast.add({ type: 'error', ...getErrorToastContent(error) });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Profile</CardTitle>
        <CardDescription>{user.email}</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSave();
          }}
        >
          <Field data-invalid={showValidationError ? 'true' : undefined}>
            <FieldLabel htmlFor="profile-name">Full name</FieldLabel>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <Input
                id="profile-name"
                value={name}
                onChange={(e) => setDraftName(e.target.value)}
                disabled={isSaving}
                aria-invalid={showValidationError || undefined}
                placeholder="Your full name"
              />
              <Button type="submit" disabled={!canSave} className="sm:shrink-0">
                {isSaving && <Spinner className="size-4" />}
                Save
              </Button>
            </div>
            {showValidationError && <FieldError>{validationError}</FieldError>}
          </Field>
        </form>
      </CardContent>
    </Card>
  );
}

function PlanCard() {
  const user = useUserContext();
  const [isStartingCheckout, setIsStartingCheckout] = useState(false);
  const [isOpeningPortal, setIsOpeningPortal] = useState(false);

  if (!user) {
    return null;
  }

  const showAlert = hasPlanStatusAlert(user);
  const showActions = user.plan === Plan.FREE || user.hasBillingAccount;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          Plan <Badge variant={user.plan === Plan.PRO ? 'default' : 'secondary'}>{user.plan}</Badge>
        </CardTitle>
        <CardDescription>{getPlanDescription(user)}</CardDescription>
      </CardHeader>
      {(showAlert || showActions) && (
        <CardContent className="flex flex-col gap-4">
          <PlanStatusAlert user={user} />
          {showActions && (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {user.plan === Plan.FREE && (
                  <Button
                    disabled={isStartingCheckout || isOpeningPortal}
                    onClick={() => void runBillingAction(startProCheckout, setIsStartingCheckout)}
                  >
                    {isStartingCheckout ? (
                      <Spinner className="size-4" />
                    ) : (
                      <Icon icon={CrownIcon} />
                    )}
                    Upgrade to Pro ($5/mo)
                  </Button>
                )}
                {user.hasBillingAccount && (
                  <Button
                    variant="outline"
                    disabled={isStartingCheckout || isOpeningPortal}
                    onClick={() => void runBillingAction(openBillingPortal, setIsOpeningPortal)}
                  >
                    {isOpeningPortal ? (
                      <Spinner className="size-4" />
                    ) : (
                      <Icon icon={ExternalLinkIcon} />
                    )}
                    Manage billing
                  </Button>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                <a
                  href="https://www.michikan.dev/terms"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline-offset-4 hover:underline"
                >
                  Terms
                </a>
                {' · '}
                <a
                  href="https://www.michikan.dev/privacy"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline-offset-4 hover:underline"
                >
                  Privacy
                </a>
                {' · '}
                <a
                  href="https://www.michikan.dev/refund"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline-offset-4 hover:underline"
                >
                  Refund Policy
                </a>
              </p>
            </div>
          )}
        </CardContent>
      )}
    </Card>
  );
}

function UsageCard() {
  const { data: usage, isLoading } = useSWR<IAiUsageResponse>(AI_USAGE_KEY, {
    fetcher: () => api.get(AI_USAGE_KEY).json<IAiUsageResponse>(),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>AI runs</CardTitle>
        <CardDescription>
          {usage?.window === 'day'
            ? 'Shared across resume analysis and import. Your daily limit resets at midnight UTC.'
            : 'Shared across resume analysis and import. Free runs are a lifetime limit.'}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {isLoading || !usage ? (
          <Skeleton className="h-6 w-40" />
        ) : (
          <div className="flex flex-col gap-1">
            <span className="text-2xl font-semibold tabular-nums">
              {Math.max(usage.limit - usage.used, 0)} left
            </span>
            <span className="text-sm text-muted-foreground">
              {usage.used} of {usage.limit} used
              {usage.resetsAt && `, resets at ${formatDateTime(usage.resetsAt)}`}
            </span>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function SettingsCard() {
  const user = useUserContext();
  const [isSaving, setIsSaving] = useState(false);

  if (!user) {
    return null;
  }

  const setAutoAnalyse = async (autoAnalyseResume: boolean) => {
    setIsSaving(true);

    try {
      await api.patch(CURRENT_USER_KEY, { json: { autoAnalyseResume } });

      await mutate<IUserResponse>(CURRENT_USER_KEY, { ...user, autoAnalyseResume }, false);
    } catch (error) {
      toast.add({ type: 'error', ...getErrorToastContent(error) });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Settings</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="flex items-center justify-between gap-4">
          <Label htmlFor="auto-analyse-resume" className="font-normal leading-snug">
            Analyse resumes automatically when I save. Each run counts toward your limit.
          </Label>
          <Switch
            id="auto-analyse-resume"
            checked={user.autoAnalyseResume}
            disabled={isSaving}
            onCheckedChange={(checked) => void setAutoAnalyse(checked)}
          />
        </div>
      </CardContent>
    </Card>
  );
}

export default function UserPage() {
  const crumbs = useBreadcrumbs([{ label: 'Account' }]);
  const user = useUserContext();
  const [searchParams, setSearchParams] = useSearchParams();
  const [pollTimedOut, setPollTimedOut] = useState(false);
  const handledOutcomeRef = useRef(false);

  const isCheckoutReturn = searchParams.get('checkout') === 'return';
  const checkoutStatus = searchParams.get('status');
  const isFailedOrExpired = checkoutStatus === 'failed' || checkoutStatus === 'expired';
  const isConfirmingCheckout =
    isCheckoutReturn && !isFailedOrExpired && user?.plan !== Plan.PRO && !pollTimedOut;

  useEffect(() => {
    if (!isCheckoutReturn) {
      handledOutcomeRef.current = false;
      return;
    }

    if (handledOutcomeRef.current) {
      return;
    }

    if (isFailedOrExpired) {
      handledOutcomeRef.current = true;
      setSearchParams({}, { replace: true });
      toast.add({
        type: 'error',
        title: checkoutStatus === 'expired' ? 'Checkout expired' : 'Payment failed',
        description:
          checkoutStatus === 'expired'
            ? 'Your checkout session expired. Please try upgrading again.'
            : 'Your payment could not be completed. Please try again.',
      });
      return;
    }

    if (user?.plan === Plan.PRO) {
      handledOutcomeRef.current = true;
      setSearchParams({}, { replace: true });
      void mutate(AI_USAGE_KEY);
      toast.add({
        type: 'success',
        title: 'Welcome to Pro!',
        description: 'Your Pro subscription is now active.',
      });
    }
  }, [checkoutStatus, isCheckoutReturn, isFailedOrExpired, setSearchParams, user?.plan]);

  useEffect(() => {
    if (!isConfirmingCheckout) {
      return;
    }

    let attempts = 0;

    const intervalId = window.setInterval(() => {
      attempts += 1;
      void mutate(CURRENT_USER_KEY);
      void mutate(AI_USAGE_KEY);

      if (attempts >= MAX_CHECKOUT_POLL_ATTEMPTS) {
        window.clearInterval(intervalId);
        setPollTimedOut(true);
        setSearchParams({}, { replace: true });
        toast.add({
          type: 'info',
          title: 'Payment confirmation pending',
          description:
            'Your subscription may take a moment to activate. Refresh the page shortly to check your plan.',
        });
      }
    }, CHECKOUT_POLL_INTERVAL_MS);

    return () => window.clearInterval(intervalId);
  }, [isConfirmingCheckout, setSearchParams]);

  return (
    <div className="flex w-full flex-col items-center">
      <AppHeader crumbs={crumbs} />
      <div className="flex w-full max-w-2xl grow flex-col gap-6 px-6 pb-8 lg:px-0">
        {isConfirmingCheckout && (
          <Alert>
            <Spinner className="size-4" />
            <AlertTitle>Confirming your subscription...</AlertTitle>
            <AlertDescription>
              Waiting for payment confirmation. This usually takes a few seconds.
            </AlertDescription>
          </Alert>
        )}
        <ProfileCard />
        <PlanCard />
        <UsageCard />
        <SettingsCard />
      </div>
    </div>
  );
}
