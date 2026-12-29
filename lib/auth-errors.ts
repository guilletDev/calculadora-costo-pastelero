// Traducción centralizada de errores de Supabase Auth al español.
// Acepta tanto AuthError ({ code, message }) como Error o strings.

export const DUPLICATE_ACCOUNT_MESSAGE =
  'Ya existe una cuenta con ese email. Iniciá sesión con tu contraseña o con Google.';

interface AuthErrorLike {
  code?: unknown;
  message?: unknown;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function translateAuthError(error: unknown): string {
  const record =
    typeof error === 'object' && error !== null ? (error as AuthErrorLike) : null;
  const code = asString(record?.code).toLowerCase();
  const message =
    typeof error === 'string' ? error : asString(record?.message);
  const lowerMessage = message.toLowerCase();

  if (
    code === 'email_not_confirmed' ||
    lowerMessage.includes('email not confirmed')
  ) {
    return 'Tenés que confirmar tu email antes de iniciar sesión. Revisá tu correo.';
  }

  if (
    code === 'email_exists' ||
    code === 'user_already_exists' ||
    lowerMessage.includes('already registered') ||
    lowerMessage.includes('already been registered') ||
    lowerMessage.includes('already exists') ||
    lowerMessage.includes('user already exists')
  ) {
    return DUPLICATE_ACCOUNT_MESSAGE;
  }

  if (
    code === 'invalid_credentials' ||
    lowerMessage.includes('invalid login credentials') ||
    lowerMessage.includes('invalid email or password') ||
    lowerMessage.includes('invalid credentials')
  ) {
    return 'Email o contraseña incorrectos';
  }

  if (
    code === 'weak_password' ||
    lowerMessage.includes('password should be at least') ||
    lowerMessage.includes('weak password') ||
    lowerMessage.includes('password is too short')
  ) {
    return 'La contraseña es demasiado débil. Usá al menos 6 caracteres.';
  }

  if (
    code === 'same_password' ||
    lowerMessage.includes('should be different from the old password') ||
    lowerMessage.includes('same password')
  ) {
    return 'La nueva contraseña debe ser distinta de la actual.';
  }

  if (
    code.includes('rate_limit') ||
    lowerMessage.includes('rate limit') ||
    lowerMessage.includes('too many requests')
  ) {
    return 'Demasiados intentos. Esperá unos minutos y volvé a intentar.';
  }

  if (
    code === 'email_address_invalid' ||
    lowerMessage.includes('unable to validate email') ||
    lowerMessage.includes('email address is invalid') ||
    lowerMessage === 'invalid email'
  ) {
    return 'Ingresá un email válido.';
  }

  if (
    code === 'signup_disabled' ||
    lowerMessage.includes('signups not allowed')
  ) {
    return 'El registro está deshabilitado por el momento.';
  }

  console.error('[auth-errors] Error de Auth no reconocido:', { code, message });
  return 'No pudimos completar la operación. Intentá de nuevo.';
}
