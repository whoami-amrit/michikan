import { CurrentUser } from '@common/decorators/current-user.decorator';
import { Public } from '@common/decorators/public.decorator';
import type { IJwtAccessPayload } from '@common/types/jwt-payload.interface';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Optional,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request } from 'express';
import { createZodDto } from 'nestjs-zod';
import {
  CreateResumeSchema,
  IGetResumesResponse,
  IGuestAnalysisConfigResponse,
  IGuestAnalysisResponse,
  IGuestExtractResumeResponse,
  IQueueAnalysisResponse,
  ListResumesQuerySchema,
  ResumeJsonSchema,
  UpdateResumeSchema,
} from 'shared';
import { z } from 'zod';

import { GuestAnalysisService } from './analysis/guest-analysis.service';
import { MAX_RESUME_FILE_BYTES } from './extraction/file-validator';
import { GuestExtractionService } from './extraction/guest-extraction.service';
import { ResumeService } from './resumes.service';

class CreateResumeDto extends createZodDto(CreateResumeSchema) {}
class RenderResumeJsonDto extends createZodDto(z.object({ json: ResumeJsonSchema })) {}
class ListResumesQueryDto extends createZodDto(ListResumesQuerySchema) {}
class UpdateResumeDto extends createZodDto(UpdateResumeSchema) {}

function getInlinePdfFilename(resumeName?: string): string {
  const baseName = (resumeName ?? '').trim().replace(/\.pdf$/i, '');
  const slug = baseName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100)
    .replace(/-+$/g, '');

  return `${slug.length > 0 ? slug : 'resume'}.pdf`;
}

function getClientIp(request: Request): string {
  const cfIp = request.headers['cf-connecting-ip'];
  if (typeof cfIp === 'string' && cfIp.trim().length > 0) {
    return cfIp.trim();
  }

  const forwardedFor = request.headers['x-forwarded-for'];
  if (typeof forwardedFor === 'string' && forwardedFor.trim().length > 0) {
    const firstIp = forwardedFor.split(',')[0]?.trim();
    if (firstIp) {
      return firstIp;
    }
  } else if (Array.isArray(forwardedFor) && forwardedFor.length > 0) {
    const firstIp = forwardedFor[0]?.split(',')[0]?.trim();
    if (firstIp) {
      return firstIp;
    }
  }

  const realIp = request.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim().length > 0) {
    return realIp.trim();
  }

  if (request.ip && request.ip.trim().length > 0) {
    return request.ip.trim();
  }

  if (request.socket.remoteAddress && request.socket.remoteAddress.trim().length > 0) {
    return request.socket.remoteAddress.trim();
  }

  return 'unknown';
}

@Controller('resumes')
export class ResumeController {
  constructor(
    private readonly resumeService: ResumeService,
    @Optional()
    private readonly guestExtractionService?: GuestExtractionService,
    @Optional()
    private readonly guestAnalysisService?: GuestAnalysisService,
  ) {}

  @Post('preview')
  @HttpCode(HttpStatus.OK)
  async renderPreviewResume(@Body() body: RenderResumeJsonDto): Promise<StreamableFile> {
    const pdfBuffer = await this.resumeService.renderEphemeralPdf(body.json);
    return new StreamableFile(pdfBuffer, {
      type: 'application/pdf',
      disposition: 'inline; filename="resume.pdf"',
    });
  }

  @Public()
  @Post('guest/render')
  @HttpCode(HttpStatus.OK)
  async renderGuestResume(@Body() body: RenderResumeJsonDto): Promise<StreamableFile> {
    const pdfBuffer = await this.resumeService.renderEphemeralPdf(body.json);
    return new StreamableFile(pdfBuffer, {
      type: 'application/pdf',
      disposition: 'inline; filename="resume.pdf"',
    });
  }

  @Public()
  @Post('guest/extract')
  @HttpCode(HttpStatus.ACCEPTED)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_RESUME_FILE_BYTES } }))
  extractGuestResume(
    @Req() request: Request,
    @UploadedFile() file?: Express.Multer.File,
  ): Promise<IGuestExtractResumeResponse> {
    if (!this.guestExtractionService) {
      throw new Error('GuestExtractionService is not configured');
    }

    return this.guestExtractionService.startExtraction(getClientIp(request), file);
  }

  @Public()
  @Get('guest/extract/:jobId')
  getGuestExtraction(@Param('jobId') jobId: string): Promise<IGuestExtractResumeResponse> {
    if (!this.guestExtractionService) {
      throw new Error('GuestExtractionService is not configured');
    }

    return this.guestExtractionService.getExtraction(jobId);
  }

  @Public()
  @Get('guest/analysis/config')
  getGuestAnalysisConfig(): Promise<IGuestAnalysisConfigResponse> {
    if (!this.guestAnalysisService) {
      throw new Error('GuestAnalysisService is not configured');
    }

    return this.guestAnalysisService.getConfig();
  }

  @Public()
  @Post('guest/analysis')
  @HttpCode(HttpStatus.ACCEPTED)
  startGuestAnalysis(
    @Req() request: Request,
    @Body() body: RenderResumeJsonDto,
  ): Promise<IGuestAnalysisResponse> {
    if (!this.guestAnalysisService) {
      throw new Error('GuestAnalysisService is not configured');
    }

    return this.guestAnalysisService.startAnalysis(getClientIp(request), body.json);
  }

  @Public()
  @Get('guest/analysis/:jobId')
  getGuestAnalysis(@Param('jobId') jobId: string): Promise<IGuestAnalysisResponse> {
    if (!this.guestAnalysisService) {
      throw new Error('GuestAnalysisService is not configured');
    }

    return this.guestAnalysisService.getAnalysis(jobId);
  }

  @Get('worker/:id/pdf')
  @Header('Cache-Control', 'private, max-age=300')
  async getRenderedPdf(
    @Param('id', ParseIntPipe) workerId: number,
    @CurrentUser() user: IJwtAccessPayload,
  ): Promise<StreamableFile> {
    const { buffer, resumeName } = await this.resumeService.getRenderedPdfBuffer(
      workerId,
      user.sub,
    );
    return new StreamableFile(buffer, {
      type: 'application/pdf',
      disposition: `inline; filename="${getInlinePdfFilename(resumeName)}"`,
    });
  }

  @Get('worker/:id')
  async getRenderStatus(
    @Param('id', ParseIntPipe) resumeId: number,
    @CurrentUser() user: IJwtAccessPayload,
  ) {
    return await this.resumeService.getRenderStatus(resumeId, user.sub);
  }

  @Get()
  getAll(
    @CurrentUser() user: IJwtAccessPayload,
    @Query() query: ListResumesQueryDto,
  ): Promise<IGetResumesResponse[]> {
    return this.resumeService.getAll(user.sub, query);
  }

  @Get(':id')
  getById(@Param('id', ParseIntPipe) resumeId: number, @CurrentUser() user: IJwtAccessPayload) {
    return this.resumeService.get(user.sub, resumeId);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  create(@Body() body: CreateResumeDto, @CurrentUser() user: IJwtAccessPayload) {
    return this.resumeService.create(user.sub, body);
  }

  @Post(':id/render')
  @HttpCode(HttpStatus.ACCEPTED)
  async getRenderedResume(
    @Param('id', ParseIntPipe) jobId: number,
    @CurrentUser() user: IJwtAccessPayload,
  ) {
    return await this.resumeService.renderPdf(jobId, user.sub);
  }

  @Post(':id/analysis')
  @HttpCode(HttpStatus.ACCEPTED)
  requestAnalysis(
    @Param('id', ParseIntPipe) resumeId: number,
    @CurrentUser() user: IJwtAccessPayload,
  ): Promise<IQueueAnalysisResponse> {
    return this.resumeService.requestAnalysis(user.sub, resumeId);
  }

  @Patch(':id')
  async update(
    @Param('id', ParseIntPipe) resumeId: number,
    @Body() body: UpdateResumeDto,
    @CurrentUser() user: IJwtAccessPayload,
  ) {
    return this.resumeService.update(resumeId, user.sub, body);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async delete(
    @Param('id', ParseIntPipe) resumeId: number,
    @CurrentUser() user: IJwtAccessPayload,
  ) {
    await this.resumeService.delete(resumeId, user.sub);
  }
}
