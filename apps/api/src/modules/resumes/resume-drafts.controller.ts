import { CurrentUser } from '@common/decorators/current-user.decorator';
import type { IJwtAccessPayload } from '@common/types/jwt-payload.interface';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Resume } from 'db';
import { createZodDto } from 'nestjs-zod';
import {
  CreateResumeDraftSchema,
  ICreateResumeDraftResponse,
  IExtractResumeDraftResponse,
  IResumeDraftListItem,
  IResumeDraftResponse,
  UpdateResumeDraftSchema,
} from 'shared';

import { MAX_RESUME_FILE_BYTES } from './extraction/file-validator';
import { ResumeDraftsService } from './resume-drafts.service';

class CreateResumeDraftDto extends createZodDto(CreateResumeDraftSchema) {}
class UpdateResumeDraftDto extends createZodDto(UpdateResumeDraftSchema) {}

/**
 * Exposes CRUD and publish endpoints for user resume drafts.
 */
@Controller('resumes/drafts')
export class ResumeDraftsController {
  constructor(private readonly resumeDraftsService: ResumeDraftsService) {}

  @Get()
  listDrafts(@CurrentUser() user: IJwtAccessPayload): Promise<IResumeDraftListItem[]> {
    return this.resumeDraftsService.listDrafts(user.sub);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  createDraft(
    @CurrentUser() user: IJwtAccessPayload,
    @Body() body: CreateResumeDraftDto,
  ): Promise<ICreateResumeDraftResponse> {
    return this.resumeDraftsService.createDraft(user.sub, body);
  }

  @Post('extract')
  @HttpCode(HttpStatus.ACCEPTED)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_RESUME_FILE_BYTES } }))
  extract(
    @CurrentUser() user: IJwtAccessPayload,
    @UploadedFile() file?: Express.Multer.File,
  ): Promise<IExtractResumeDraftResponse> {
    return this.resumeDraftsService.startExtraction(user.sub, file);
  }

  @Get(':id')
  getDraft(
    @CurrentUser() user: IJwtAccessPayload,
    @Param('id') id: string,
  ): Promise<IResumeDraftResponse> {
    return this.resumeDraftsService.getDraft(user.sub, id);
  }

  @Patch(':id')
  updateDraft(
    @CurrentUser() user: IJwtAccessPayload,
    @Param('id') id: string,
    @Body() body: UpdateResumeDraftDto,
  ): Promise<IResumeDraftResponse> {
    return this.resumeDraftsService.updateDraft(user.sub, id, body);
  }

  @Post(':id/publish')
  @HttpCode(HttpStatus.CREATED)
  publishDraft(
    @CurrentUser() user: IJwtAccessPayload,
    @Param('id') id: string,
    @Body() body?: unknown,
  ): Promise<Resume> {
    return this.resumeDraftsService.publishDraft(user.sub, id, body);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteDraft(
    @CurrentUser() user: IJwtAccessPayload,
    @Param('id') id: string,
  ): Promise<void> {
    await this.resumeDraftsService.deleteDraft(user.sub, id);
  }
}
