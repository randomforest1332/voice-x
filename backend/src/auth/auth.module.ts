import { Global, Module } from '@nestjs/common';
import { SupabaseService } from './supabase.service';

/**
 * Provides Supabase-backed authentication. Global so the AuthGuard (registered
 * in AppModule) and any service can inject SupabaseService.
 */
@Global()
@Module({
  providers: [SupabaseService],
  exports: [SupabaseService],
})
export class AuthModule {}
