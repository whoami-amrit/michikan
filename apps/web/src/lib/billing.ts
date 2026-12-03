import type { ICheckoutSessionResponse, ICustomerPortalResponse } from 'shared';

import { api } from '@/lib/utils';

export const startProCheckout = async () => {
  const { checkoutUrl } = await api
    .post('/billing/checkout', { json: { plan: 'pro' } })
    .json<ICheckoutSessionResponse>();
  window.location.assign(checkoutUrl);
};

export const openBillingPortal = async () => {
  const { portalUrl } = await api.post('/billing/portal').json<ICustomerPortalResponse>();
  window.location.assign(portalUrl);
};
