import { withCorsHeaders } from '@/lib/cors';
import { notFound } from '@/lib/response';

export function OPTIONS() {
  return withCorsHeaders(notFound());
}

export async function GET() {
  return withCorsHeaders(notFound());
}
