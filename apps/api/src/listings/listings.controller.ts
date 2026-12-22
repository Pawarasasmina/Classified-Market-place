import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { rolesForPermission } from '../common/admin-permissions';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { VerifiedPhoneGuard } from '../common/guards/verified-phone.guard';
import { UploadListingImageDto } from '../media/dto/upload-listing-image.dto';
import { MAX_LISTING_IMAGE_BYTES } from '../media/media.constants';
import { MediaService } from '../media/media.service';
import type { UploadedImageFile } from '../media/media.service';
import { CompleteListingPaymentDto } from './dto/complete-listing-payment.dto';
import { BulkImportListingsDto } from './dto/bulk-import-listings.dto';
import { CreateListingDto } from './dto/create-listing.dto';
import { CreatePriorityRuleDto } from './dto/create-priority-rule.dto';
import { ModerateListingDto } from './dto/moderate-listing.dto';
import { QueryListingsDto } from './dto/query-listings.dto';
import { SaveListingDraftDto } from './dto/save-listing-draft.dto';
import { RecordListingViewDto } from './dto/record-listing-view.dto';
import { UpdateListingDto } from './dto/update-listing.dto';
import { UpdateListingPriorityOverrideDto } from './dto/update-listing-priority-override.dto';
import { UpdatePriorityRuleDto } from './dto/update-priority-rule.dto';
import { ListingsService } from './listings.service';

@Controller('listings')
export class ListingsController {
  constructor(
    private readonly listingsService: ListingsService,
    private readonly mediaService: MediaService,
  ) {}

  @Get()
  findAll(
    @Query() query: QueryListingsDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.listingsService.findAll(query, false, (source) =>
      response.setHeader('X-Search-Source', source),
    );
  }

  @Get('admin/all')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(...rolesForPermission('LISTINGS_READ'))
  findAllForAdmin(@Query() query: QueryListingsDto) {
    return this.listingsService.findAll(query, true);
  }

  @Post('admin/bulk')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(...rolesForPermission('LISTINGS_MODERATE'))
  bulkImport(
    @CurrentUser() user: { id: string; role: string },
    @Body() dto: BulkImportListingsDto,
  ) {
    return this.listingsService.bulkImport(user, dto);
  }

  @Post('admin/delete-all')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(...rolesForPermission('LISTINGS_MODERATE'))
  deleteAll(@CurrentUser() user: { id: string }) {
    return this.listingsService.deleteAll(user);
  }

  @Get('admin/priority-rules')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(...rolesForPermission('LISTINGS_PRIORITY'))
  listPriorityRules() {
    return this.listingsService.listPriorityRules();
  }

  @Post('admin/priority-rules')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(...rolesForPermission('LISTINGS_PRIORITY'))
  createPriorityRule(@Body() dto: CreatePriorityRuleDto) {
    return this.listingsService.createPriorityRule(dto);
  }

  @Patch('admin/priority-rules/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(...rolesForPermission('LISTINGS_PRIORITY'))
  updatePriorityRule(
    @Param('id') id: string,
    @Body() dto: UpdatePriorityRuleDto,
  ) {
    return this.listingsService.updatePriorityRule(id, dto);
  }

  @Delete('admin/priority-rules/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(...rolesForPermission('LISTINGS_PRIORITY'))
  deletePriorityRule(@Param('id') id: string) {
    return this.listingsService.deletePriorityRule(id);
  }

  @Patch('admin/:id/priority-override')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(...rolesForPermission('LISTINGS_PRIORITY'))
  updatePriorityOverride(
    @Param('id') id: string,
    @Body() dto: UpdateListingPriorityOverrideDto,
  ) {
    return this.listingsService.updatePriorityOverride(id, dto);
  }

  @Get('me/items')
  @UseGuards(JwtAuthGuard)
  findMine(@CurrentUser() user: { id: string }) {
    return this.listingsService.findMine(user.id);
  }

  @Get('me/quota')
  @UseGuards(JwtAuthGuard)
  getMyListingQuota(
    @CurrentUser() user: { id: string },
    @Query() query: QueryListingsDto,
  ) {
    return this.listingsService.getMyListingQuota(user.id, query.categorySlug);
  }

  @Get('me/saved')
  @UseGuards(JwtAuthGuard)
  findMySavedListings(@CurrentUser() user: { id: string }) {
    return this.listingsService.findSaved(user.id);
  }

  @Get('me/items/:id')
  @UseGuards(JwtAuthGuard)
  findMineOne(
    @CurrentUser() user: { id: string; role: string },
    @Param('id') id: string,
  ) {
    return this.listingsService.findOneForUser(user, id);
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.listingsService.findOne(id);
  }

  @Post(':id/views')
  recordView(@Param('id') id: string, @Body() dto: RecordListingViewDto) {
    return this.listingsService.recordView(id, dto);
  }

  @Post(':id/save')
  @UseGuards(JwtAuthGuard)
  saveListing(@CurrentUser() user: { id: string }, @Param('id') id: string) {
    return this.listingsService.saveListing(user.id, id);
  }

  @Delete(':id/save')
  @UseGuards(JwtAuthGuard)
  unsaveListing(@CurrentUser() user: { id: string }, @Param('id') id: string) {
    return this.listingsService.unsaveListing(user.id, id);
  }

  @Post()
  @UseGuards(JwtAuthGuard, VerifiedPhoneGuard)
  create(
    @CurrentUser() user: { id: string; role: string; phoneVerified: boolean },
    @Body() createListingDto: CreateListingDto,
  ) {
    return this.listingsService.create(user, createListingDto);
  }

  @Post('drafts')
  @UseGuards(JwtAuthGuard)
  saveDraft(
    @CurrentUser() user: { id: string; role: string },
    @Body() saveListingDraftDto: SaveListingDraftDto,
  ) {
    return this.listingsService.saveDraft(user, saveListingDraftDto);
  }

  @Post(':id/publish')
  @UseGuards(JwtAuthGuard, VerifiedPhoneGuard)
  publishDraft(
    @CurrentUser() user: { id: string; role: string; phoneVerified: boolean },
    @Param('id') id: string,
    @Body() createListingDto: CreateListingDto,
  ) {
    return this.listingsService.publishDraft(user, id, createListingDto);
  }

  @Post(':id/payment/succeed')
  @UseGuards(JwtAuthGuard)
  markListingPaymentSucceeded(
    @CurrentUser() user: { id: string; role: string },
    @Param('id') id: string,
    @Body() dto: CompleteListingPaymentDto,
  ) {
    return this.listingsService.markListingPaymentSucceeded(user, id, dto);
  }

  @Get('me/items/:id/fee-decision')
  @UseGuards(JwtAuthGuard)
  getFeeDecision(
    @CurrentUser() user: { id: string; role: string },
    @Param('id') id: string,
  ) {
    return this.listingsService.getListingFeeDecisionForActor(user, id);
  }

  @Post(':id/payment/wallet')
  @UseGuards(JwtAuthGuard)
  payListingFromWallet(
    @CurrentUser() user: { id: string; role: string },
    @Param('id') id: string,
  ) {
    return this.listingsService.payListingFeeFromWallet(user, id);
  }

  @Post('admin/reconcile-pending-charges')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(...rolesForPermission('WALLETS_WRITE'))
  reconcilePendingCharges() {
    return this.listingsService.reconcileLegacyListingCharges();
  }

  @Post('images')
  @UseGuards(JwtAuthGuard)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_LISTING_IMAGE_BYTES + 1, files: 1 },
    }),
  )
  uploadImage(
    @CurrentUser() user: { id: string; role?: string },
    @Body() dto: UploadListingImageDto,
    @UploadedFile() file?: UploadedImageFile,
  ) {
    return this.mediaService.uploadListingImage(
      user,
      file,
      dto.listingId,
      dto.uploadKey,
    );
  }

  @Patch(':id')
  @UseGuards(JwtAuthGuard)
  update(
    @CurrentUser() user: { id: string; role: string },
    @Param('id') id: string,
    @Body() updateListingDto: UpdateListingDto,
  ) {
    return this.listingsService.update(user, id, updateListingDto);
  }

  @Delete(':id')
  @UseGuards(JwtAuthGuard)
  remove(
    @CurrentUser() user: { id: string; role: string },
    @Param('id') id: string,
  ) {
    return this.listingsService.remove(user, id);
  }

  @Patch('admin/:id/moderate')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(...rolesForPermission('LISTINGS_MODERATE'))
  moderate(
    @CurrentUser() user: { id: string },
    @Param('id') id: string,
    @Body() dto: ModerateListingDto,
  ) {
    return this.listingsService.moderate(user, id, dto);
  }
}
