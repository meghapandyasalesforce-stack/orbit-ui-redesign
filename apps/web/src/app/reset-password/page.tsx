import { redirect } from 'next/navigation';

// Old emailed links (/reset-password?token=...) still work: they land on the login page.
export default async function ResetPasswordRedirect({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;
  redirect(token ? `/login?reset=${encodeURIComponent(token)}` : '/login?forgot=1');
}
