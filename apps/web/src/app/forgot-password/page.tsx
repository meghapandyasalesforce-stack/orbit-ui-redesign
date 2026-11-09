import { redirect } from 'next/navigation';

// Old standalone page: the flow now lives on the login page.
export default function ForgotPasswordRedirect() {
  redirect('/login?forgot=1');
}
