import appConfig from '@config/app.config';
import type { ConfigType } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Queue } from 'bullmq';
import type { Request, Response } from 'express';

import type { PrismaService } from '@/infra/database/prisma.service';

import { AuthService } from './auth.service';
import { ACCESS_TOKEN_COOKIE_NAME, REFRESH_TOKEN_COOKIE_NAME } from './constants';
import { IOtpEmailJobData } from './types';

const JWT_SECRET = 'test-jwt-secret-for-auth-service-spec';
const COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: 'lax',
  secure: true,
  path: '/api/v1',
};

function asStub<T>(value: unknown): T {
  return value as T;
}

describe('AuthService', () => {
  let service: AuthService;
  let jwtService: JwtService;
  let sessionDeleteMany: jest.Mock;
  let clearCookie: jest.Mock;
  let res: Response;

  beforeEach(() => {
    sessionDeleteMany = jest.fn().mockResolvedValue({ count: 1 });
    clearCookie = jest.fn();
    res = asStub<Response>({ clearCookie });

    const prismaMock = asStub<PrismaService>({
      session: {
        deleteMany: sessionDeleteMany,
      },
    });

    jwtService = new JwtService();
    const emailQueueMock = asStub<Queue<IOtpEmailJobData>>({});
    const configMock = {
      jwtSecret: JWT_SECRET,
    } as ConfigType<typeof appConfig>;

    service = new AuthService(prismaMock, jwtService, emailQueueMock, configMock);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('logout', () => {
    it('deletes session row via deleteMany and clears both auth cookies when refresh cookie is valid', async () => {
      const refreshToken = await jwtService.signAsync(
        { sub: 1, sid: 'sid_123', type: 'refresh' },
        { secret: JWT_SECRET, expiresIn: '7d' },
      );
      const req = asStub<Request>({
        cookies: { [REFRESH_TOKEN_COOKIE_NAME]: refreshToken },
      });

      await service.logout(1, req, res);

      expect(sessionDeleteMany).toHaveBeenCalledTimes(1);
      expect(sessionDeleteMany).toHaveBeenCalledWith({
        where: { id: 'sid_123', userId: 1 },
      });
      expect(clearCookie).toHaveBeenCalledTimes(2);
      expect(clearCookie).toHaveBeenCalledWith(ACCESS_TOKEN_COOKIE_NAME, COOKIE_OPTIONS);
      expect(clearCookie).toHaveBeenCalledWith(REFRESH_TOKEN_COOKIE_NAME, COOKIE_OPTIONS);
    });

    it('deletes session row even when refresh token is expired when signature is valid', async () => {
      const expiredRefreshToken = await jwtService.signAsync(
        { sub: 1, sid: 'sid_expired', type: 'refresh' },
        { secret: JWT_SECRET, expiresIn: '-10s' },
      );
      const req = asStub<Request>({
        cookies: { [REFRESH_TOKEN_COOKIE_NAME]: expiredRefreshToken },
      });

      await service.logout(1, req, res);

      expect(sessionDeleteMany).toHaveBeenCalledTimes(1);
      expect(sessionDeleteMany).toHaveBeenCalledWith({
        where: { id: 'sid_expired', userId: 1 },
      });
      expect(clearCookie).toHaveBeenCalledTimes(2);
      expect(clearCookie).toHaveBeenCalledWith(ACCESS_TOKEN_COOKIE_NAME, COOKIE_OPTIONS);
      expect(clearCookie).toHaveBeenCalledWith(REFRESH_TOKEN_COOKIE_NAME, COOKIE_OPTIONS);
    });

    it('does not delete session when refresh token sub does not match userId and still clears cookies', async () => {
      const otherUserToken = await jwtService.signAsync(
        { sub: 2, sid: 'sid_other', type: 'refresh' },
        { secret: JWT_SECRET, expiresIn: '7d' },
      );
      const req = asStub<Request>({
        cookies: { [REFRESH_TOKEN_COOKIE_NAME]: otherUserToken },
      });

      await service.logout(1, req, res);

      expect(sessionDeleteMany).not.toHaveBeenCalled();
      expect(clearCookie).toHaveBeenCalledTimes(2);
      expect(clearCookie).toHaveBeenCalledWith(ACCESS_TOKEN_COOKIE_NAME, COOKIE_OPTIONS);
      expect(clearCookie).toHaveBeenCalledWith(REFRESH_TOKEN_COOKIE_NAME, COOKIE_OPTIONS);
    });

    it('clears cookies cleanly when refresh cookie is absent or invalid', async () => {
      const reqWithoutCookie = asStub<Request>({ cookies: {} });

      await service.logout(1, reqWithoutCookie, res);

      expect(sessionDeleteMany).not.toHaveBeenCalled();
      expect(clearCookie).toHaveBeenCalledTimes(2);
      expect(clearCookie).toHaveBeenCalledWith(ACCESS_TOKEN_COOKIE_NAME, COOKIE_OPTIONS);
      expect(clearCookie).toHaveBeenCalledWith(REFRESH_TOKEN_COOKIE_NAME, COOKIE_OPTIONS);

      clearCookie.mockClear();
      const wrongSecretToken = await jwtService.signAsync(
        { sub: 1, sid: 'sid_bad', type: 'refresh' },
        { secret: 'wrong-secret', expiresIn: '7d' },
      );
      const reqWithInvalidCookie = asStub<Request>({
        cookies: { [REFRESH_TOKEN_COOKIE_NAME]: wrongSecretToken },
      });

      await service.logout(1, reqWithInvalidCookie, res);

      expect(sessionDeleteMany).not.toHaveBeenCalled();
      expect(clearCookie).toHaveBeenCalledTimes(2);
      expect(clearCookie).toHaveBeenCalledWith(ACCESS_TOKEN_COOKIE_NAME, COOKIE_OPTIONS);
      expect(clearCookie).toHaveBeenCalledWith(REFRESH_TOKEN_COOKIE_NAME, COOKIE_OPTIONS);
    });
  });
});
