type RegistrationError = {code?: string; status?: number; message?: string}

export function registrationError({code,status,message=''}:RegistrationError):string {
  if (code==='over_email_send_rate_limit' || /email rate limit/i.test(message))
    return 'The project has reached its email limit. Check your inbox and spam for a confirmation link. If none arrived, wait an hour before trying again.'
  if (code==='over_request_rate_limit' || status===429)
    return 'Too many attempts. Wait a few minutes before trying again.'
  if (code==='email_address_not_authorized' || /not authorized to send|email address not authorized/i.test(message))
    return 'This project cannot send confirmation emails to this address. The project owner needs to configure email delivery.'
  if (code==='email_address_invalid' || code==='validation_failed' && /email/i.test(message))
    return 'Check the spelling of your email address.'
  if (code==='user_already_exists' || code==='email_exists' || /already registered/i.test(message))
    return 'An account already exists. Use Sign In or check your inbox for a confirmation link.'
  if (code==='weak_password' || /password/i.test(message))
    return 'Choose a stronger password and try again.'
  if (/network|connection|fetch/i.test(message))
    return 'Could not reach the sign-up service. Check your connection and try again.'
  if (/confirmation email/i.test(message))
    return 'The service could not send the confirmation email. Please try again later.'
  return 'Registration could not finish. Please try again later.' + (code ? ' Reference: '+code : '')
}
