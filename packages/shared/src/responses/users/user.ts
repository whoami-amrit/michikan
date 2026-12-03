import { Plan, User } from 'db';

export interface IUserResponse extends Required<Pick<User, 'name' | 'id' | 'email' | 'createdAt'>> {
  plan: Plan;
  planExpiresAt: string | null;
  hasBillingAccount: boolean;
  subscriptionStatus: string | null;
  cancelAtNextBillingDate: boolean;
  autoAnalyseResume: boolean;
  verified: boolean;
}
