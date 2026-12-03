import paymentsConfig from './payments.config';

const TEST_PRO_PRODUCT_ID = 'pdt_0NtFBLbXal7jMBZyYG0Aa';

describe('paymentsConfig', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.DODO_PAYMENTS_ENVIRONMENT;
    delete process.env.DODO_PAYMENTS_PRO_PRODUCT_ID;
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('falls back to TEST_PRO_PRODUCT_ID in test_mode when env var is unset', () => {
    process.env.DODO_PAYMENTS_ENVIRONMENT = 'test_mode';

    const config = paymentsConfig();

    expect(config.environment).toBe('test_mode');
    expect(config.proProductId).toBe(TEST_PRO_PRODUCT_ID);
  });

  it('succeeds in live_mode when DODO_PAYMENTS_PRO_PRODUCT_ID is set to a live product ID', () => {
    process.env.DODO_PAYMENTS_ENVIRONMENT = 'live_mode';
    process.env.DODO_PAYMENTS_PRO_PRODUCT_ID = 'pdt_live_12345';

    const config = paymentsConfig();

    expect(config.environment).toBe('live_mode');
    expect(config.proProductId).toBe('pdt_live_12345');
  });

  it('throws in live_mode when DODO_PAYMENTS_PRO_PRODUCT_ID is unset or empty', () => {
    process.env.DODO_PAYMENTS_ENVIRONMENT = 'live_mode';

    expect(() => paymentsConfig()).toThrow();

    process.env.DODO_PAYMENTS_PRO_PRODUCT_ID = '   ';
    expect(() => paymentsConfig()).toThrow();
  });

  it('throws in live_mode when DODO_PAYMENTS_PRO_PRODUCT_ID equals TEST_PRO_PRODUCT_ID', () => {
    process.env.DODO_PAYMENTS_ENVIRONMENT = 'live_mode';
    process.env.DODO_PAYMENTS_PRO_PRODUCT_ID = TEST_PRO_PRODUCT_ID;

    expect(() => paymentsConfig()).toThrow();
  });
});
