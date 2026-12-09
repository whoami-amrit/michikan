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
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  StreamableFile,
} from '@nestjs/common';
import { createZodDto } from 'nestjs-zod';
import {
  CreateResumeSchema,
  IGetResumesResponse,
  IQueueAnalysisResponse,
  ListResumesQuerySchema,
  ResumeJsonSchema,
  UpdateResumeSchema,
} from 'shared';
import { z } from 'zod';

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

@Controller('resumes')
export class ResumeController {
  constructor(private readonly resumeService: ResumeService) {}

  @Post('preview')
  @HttpCode(HttpStatus.OK)
  async renderPreviewResume(@Body() body: RenderResumeJsonDto): Promise<StreamableFile> {
    const pdfBuffer = await this.resumeService.renderPreviewPdf(body.json);
    return new StreamableFile(pdfBuffer, {
      type: 'application/pdf',
      disposition: 'inline; filename="resume.pdf"',
    });
  }

  @Public()
  @Post('guest/render')
  @HttpCode(HttpStatus.OK)
  async renderGuestResume(@Body() body: RenderResumeJsonDto): Promise<StreamableFile> {
    const pdfBuffer = await this.resumeService.renderGuestPdf(body.json);
    return new StreamableFile(pdfBuffer, {
      type: 'application/pdf',
      disposition: 'inline; filename="resume.pdf"',
    });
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
