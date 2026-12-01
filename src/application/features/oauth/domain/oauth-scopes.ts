import { OAuthScope } from './oauth-scope';

/**
 * Everything a connected app (ChatGPT plugin) can be allowed to do, per shop module. Changes made through a write
 * scope are still only previews until the person confirms them in the chat.
 */
export const OAUTH_SCOPES: readonly OAuthScope[] = [
  {
    id: 'inventory:read',
    module: 'inventory',
    level: 'view',
    title: 'View stock and print labels',
    description: 'Search items, see stock totals and prepare barcode labels for printing.',
  },
  {
    id: 'inventory:write',
    module: 'inventory',
    level: 'edit',
    title: 'Add and update stock',
    description: 'Prepare new items and changes. Each one is saved only after you confirm it.',
  },
  {
    id: 'customers:read',
    module: 'customers',
    level: 'view',
    title: 'View customers',
    description: 'Find customers by name or phone (phone numbers stay partly hidden).',
  },
  {
    id: 'customers:write',
    module: 'customers',
    level: 'edit',
    title: 'Add customers',
    description: 'Prepare new customers. Each one is saved only after you confirm it.',
  },
  {
    id: 'loans:read',
    module: 'loans',
    level: 'view',
    title: 'View loans, dues and deposits',
    description: 'See girvi loans, unpaid dues and deposit balances.',
  },
  {
    id: 'loans:write',
    module: 'loans',
    level: 'edit',
    title: 'Record loans, payments and deposits',
    description:
      'Prepare new loans, interest or principal payments and deposits. Each one is saved only after you confirm it.',
  },
  {
    id: 'billing:read',
    module: 'billing',
    level: 'view',
    title: 'View sales bills',
    description: 'Find and open your sales bills, with links to print, download or share them.',
  },
  {
    id: 'billing:write',
    module: 'billing',
    level: 'edit',
    title: 'Make and edit sales bills',
    description:
      'Prepare new bills from your stock (priced with the rate you give) and changes to bills. Each one is saved only after you confirm it.',
  },
  {
    id: 'marketing:read',
    module: 'marketing',
    level: 'view',
    title: 'View marketing and Instagram posts',
    description: 'See your AI photos and reels, music tracks and scheduled Instagram posts, and draft captions.',
  },
  {
    id: 'marketing:write',
    module: 'marketing',
    level: 'edit',
    title: 'Make marketing and schedule Instagram posts',
    description:
      'Start AI photoshoots and reels of your stock, and schedule or cancel Instagram posts. Each one happens only after you confirm it.',
  },
  {
    id: 'reports:read',
    module: 'reports',
    level: 'view',
    title: 'View business reports',
    description: 'Totals: open loans, money due, deposits held and stock value.',
  },
];
