// Runs on Supabase. All the work is in account.js; this file only hands it the project's own address and key.
import { accountFunction } from './account.js';

const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}');
Deno.serve(accountFunction({
  url: Deno.env.get('SUPABASE_URL')!,
  secretKey: keys.default ?? Object.values(keys)[0] ?? Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
}));
