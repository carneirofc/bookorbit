import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { AppSettingsController } from '../../modules/app-settings/app-settings.controller';
import { EmailProviderController } from '../../modules/email/email-provider.controller';
import { KoboUserController } from '../../modules/kobo/kobo-user.controller';
import { KoreaderController } from '../../modules/koreader/koreader.controller';
import { OpdsUserController } from '../../modules/opds/opds-user.controller';
import { UserController } from '../../modules/user/user.controller';
import type { ApiKeyCredential } from '../types/request-user';
import { ApiKeyPolicyGuard } from './api-key-policy.guard';

type ControllerClass = abstract new (...args: never[]) => object;
type RouteTable = Array<[reason: string, controller: ControllerClass, handlers: string[]]>;

const writeKey: ApiKeyCredential = {
  kind: 'api_key',
  keyId: 1,
  keyName: 'Administrator key',
  audience: 'api',
  access: 'write',
  libraryIds: null,
  ownerIsSuperuser: true,
};

const CLOSED: RouteTable = [
  [
    'the mail server that carries password reset links',
    EmailProviderController,
    ['create', 'update', 'remove', 'toggleShared', 'testConnection', 'setSystemProvider', 'clearSystemProvider'],
  ],
  [
    'single sign-on',
    AppSettingsController,
    [
      'listOidcProviders',
      'getOidcProvider',
      'createOidcProvider',
      'updateOidcProvider',
      'deleteOidcProvider',
      'testOidcProviderConnection',
      'reorderOidcProviders',
      'listProviderGroupMappings',
      'createProviderGroupMapping',
      'updateProviderGroupMapping',
      'deleteProviderGroupMapping',
    ],
  ],
  [
    'settings that open the server to others or hold secrets',
    AppSettingsController,
    ['listSettings', 'update', 'updateApiKeySettings', 'setInvitationLifetime', 'setStartingPermissions', 'setDefaultLibraryAccess'],
  ],
  ['OPDS sign-ins', OpdsUserController, ['create', 'update', 'delete']],
  [
    'KOReader sign-ins',
    KoreaderController,
    ['createCredentials', 'updateCredentials', 'deleteCredentials', 'testConnection', 'downloadPluginPackage'],
  ],
  ['Kobo devices', KoboUserController, ['createDevice', 'renameDevice', 'revokeDevice']],
  [
    "other people's accounts",
    UserController,
    [
      'createUser',
      'createSharedUser',
      'updateUser',
      'setPermissions',
      'setSuperuser',
      'adminResetPassword',
      'unlockUser',
      'setLibraries',
      'setContentFilters',
    ],
  ],
];

const OPEN: RouteTable = [
  ['choosing a mail server to send a book with', EmailProviderController, ['findAll', 'findOne', 'setDefault']],
  ['file naming settings', AppSettingsController, ['getUploadPattern', 'setUploadPattern', 'getDownloadPattern', 'setDownloadPattern']],
  ['listing OPDS sign-ins', OpdsUserController, ['findAll']],
  ['KOReader sync data', KoreaderController, ['getCredentials', 'getSyncStatus', 'getDevices']],
  ['Kobo devices and settings', KoboUserController, ['listDevices', 'getSettings', 'updateSettings']],
  ['listing people', UserController, ['findAll', 'findById', 'getLibraries']],
];

const byRoute = (table: RouteTable) =>
  table.flatMap(([reason, controller, handlers]) =>
    handlers.map((handler) => ({ reason, controller, handler, route: `${controller.name}.${handler}` })),
  );

describe('routes closed to API keys', () => {
  const guard = new ApiKeyPolicyGuard(new Reflector());

  function callWithKey(controller: ControllerClass, handler: string): boolean {
    const method = (controller.prototype as Record<string, unknown>)[handler];
    expect(method, `${controller.name}.${handler}`).toBeTypeOf('function');
    return guard.canActivate({
      getType: () => 'http',
      getClass: () => controller,
      getHandler: () => method,
      switchToHttp: () => ({ getRequest: () => ({ method: 'POST', user: { id: 1, credential: writeKey } }) }),
    } as unknown as ExecutionContext);
  }

  it.each(byRoute(CLOSED))('refuses $route, which reaches $reason', ({ controller, handler }) => {
    expect(() => callWithKey(controller, handler)).toThrow('API keys cannot use this route');
  });

  it.each(byRoute(OPEN))('still serves $route, for $reason', ({ controller, handler }) => {
    expect(callWithKey(controller, handler)).toBe(true);
  });
});
