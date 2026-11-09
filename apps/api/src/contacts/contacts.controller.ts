import { Body, Controller, Delete, Get, Header, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { RequirePermissions } from '../common/decorators/require-permissions.decorator';
import { AuthUser } from '../common/types/auth-user';
import { ContactsService } from './contacts.service';
import { CreateContactDto } from './dto/create-contact.dto';
import { ImportContactsDto } from './dto/import-contacts.dto';
import { ListContactsQuery } from './dto/list-contacts.dto';
import { UpdateContactDto } from './dto/update-contact.dto';

@ApiTags('contacts')
@ApiBearerAuth()
@Controller()
export class ContactsController {
  constructor(private readonly contacts: ContactsService) {}

  @Get('contacts')
  @RequirePermissions('contacts.read')
  @ApiOperation({ summary: 'Search and filter contacts' })
  list(@CurrentUser() user: AuthUser, @Query() query: ListContactsQuery) {
    return this.contacts.list(user, query);
  }

  @Get('contacts/export')
  @RequirePermissions('contacts.import')
  @Header('Content-Type', 'text/csv')
  @Header('Content-Disposition', 'attachment; filename="contacts.csv"')
  @ApiOperation({ summary: 'Export the filtered contacts as CSV' })
  export(@CurrentUser() user: AuthUser, @Query() query: ListContactsQuery) {
    return this.contacts.exportCsv(user, query);
  }

  @Get('contacts/:id')
  @RequirePermissions('contacts.read')
  @ApiOperation({ summary: 'One contact with its recent messages' })
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.contacts.get(user, id);
  }

  @Post('contacts')
  @RequirePermissions('contacts.manage')
  @ApiOperation({ summary: 'Create a contact and mirror it to Marketing Cloud' })
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateContactDto) {
    return this.contacts.create(user, dto);
  }

  @Patch('contacts/:id')
  @RequirePermissions('contacts.manage')
  @ApiOperation({ summary: 'Update a contact; consent changes are audited' })
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpdateContactDto) {
    return this.contacts.update(user, id, dto);
  }

  @Delete('contacts/:id')
  @RequirePermissions('contacts.manage')
  @ApiOperation({ summary: 'Deactivate a contact, keeping its message history' })
  deactivate(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.contacts.deactivate(user, id);
  }

  @Post('contacts/import/preview')
  @RequirePermissions('contacts.import')
  @ApiOperation({ summary: 'Dry run an import: what would be created, updated and rejected' })
  importPreview(@CurrentUser() user: AuthUser, @Body() dto: ImportContactsDto) {
    return this.contacts.importPreview(user, dto);
  }

  @Post('contacts/import')
  @RequirePermissions('contacts.import')
  @ApiOperation({ summary: 'Commit an import' })
  import(@CurrentUser() user: AuthUser, @Body() dto: ImportContactsDto) {
    return this.contacts.importCommit(user, dto);
  }

  @Get('contact-lists')
  @RequirePermissions('contacts.read')
  @ApiOperation({ summary: 'Contact lists with member counts' })
  lists(@CurrentUser() user: AuthUser) {
    return this.contacts.listCollections(user);
  }

  @Post('contact-lists')
  @RequirePermissions('contacts.manage')
  @ApiOperation({ summary: 'Create a contact list' })
  createList(
    @CurrentUser() user: AuthUser,
    @Body('name') name: string,
    @Body('description') description?: string,
  ) {
    return this.contacts.createCollection(user, name, description);
  }

  @Patch('contact-lists/:id/members')
  @RequirePermissions('contacts.manage')
  @ApiOperation({ summary: 'Add to, or replace, the members of a list' })
  setMembers(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body('contactIds') contactIds: string[],
    @Body('mode') mode: 'add' | 'replace' = 'add',
  ) {
    return this.contacts.setCollectionMembers(user, id, contactIds, mode);
  }

  @Delete('contact-lists/:id')
  @RequirePermissions('contacts.manage')
  @ApiOperation({ summary: 'Delete a list no campaign points at' })
  deleteList(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.contacts.deleteCollection(user, id);
  }
}
