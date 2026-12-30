import { createContext, useContext } from 'react'
import type { Column, Kind, Locale } from './api/client'

export type Translate = (es: string, en: string) => string
export const LocaleContext = createContext<Locale>('en')
export const browserLocale = (): Locale => (navigator.language.toLowerCase().startsWith('es') ? 'es' : 'en')
export const translate =
  (locale: Locale): Translate =>
  (es, en) =>
    locale === 'es' ? es : en

export function useLocale() {
  const locale = useContext(LocaleContext)
  return { locale, t: translate(locale) }
}

export function audioSize(bytes: number, locale: Locale) {
  if (bytes < 1000) return `${bytes} B`
  const mb = bytes >= 1_000_000
  const value = bytes / (mb ? 1_000_000 : 1000)
  return `${value.toLocaleString(locale, { maximumFractionDigits: 2 })} ${mb ? 'MB' : 'KB'}`
}

export function kindLabels(t: Translate): Record<Kind, string> {
  return {
    idea: t('Idea', 'Idea'),
    task: t('Tarea', 'Task'),
    improvement: t('Mejora', 'Improvement'),
    reminder: t('Recordatorio', 'Reminder'),
    bug: t('Error', 'Bug'),
  }
}

export function columnName(column: Column, t: Translate) {
  if (column.name) return column.name
  if (column.id === 'todo') return t('Pendiente', 'To do')
  if (column.id === 'doing') return t('En curso', 'In progress')
  if (column.id === 'done') return t('Hecho', 'Done')
  return column.id
}

export function errorText(t: Translate, code: string) {
  const messages: Record<string, string> = {
    login_required: t('Tu sesión ha caducado. Vuelve a entrar.', 'Your session expired. Sign in again.'),
    invalid_login: t('Revisa el usuario y la contraseña.', 'Check your username and password.'),
    already_initialized: t(
      'Ya hay administrador. Recarga para entrar.',
      'Setup is complete. Reload to sign in.',
    ),
    account_exists: t('El usuario o correo ya está en uso.', 'That username or email is in use.'),
    user_unknown: t(
      'No existe ese usuario. El administrador puede crear una cuenta.',
      'Unknown username. Ask an administrator to create an account.',
    ),
    already_owner: t('Ya eres el propietario.', 'You already own this backlog.'),
    backlogs_changed: t(
      'La lista de backlogs ha cambiado. Vuelve a ordenarla.',
      'Your backlog list has changed. Please reorder it again.',
    ),
    board_changed: t(
      'El tablero ha cambiado. Comprueba la posición de las tarjetas y vuelve a intentarlo.',
      'The board has changed. Check the card positions and try again.',
    ),
    forbidden: t('No tienes permiso para esta acción.', 'You don’t have permission to do that.'),
    not_found: t(
      'El elemento no existe o ya no tienes acceso.',
      'This item does not exist or is no longer accessible.',
    ),
    invalid_input: t('Revisa los datos introducidos.', 'Check the information you entered.'),
    invalid_invitation: t(
      'La invitación no es válida o ha caducado. Solicita otra.',
      'This invitation is invalid or expired. Request a new one.',
    ),
    invitation_exists: t(
      'Ya hay una invitación. Puedes reenviarla.',
      'An invitation already exists. You can resend it.',
    ),
    confirm_share: t('Confirma que quieres compartir el contenido.', 'Please confirm sharing this content.'),
    invalid_column: t(
      'La columna ha cambiado. Actualiza el tablero.',
      'The column changed. Refresh the board.',
    ),
    column_in_use: t(
      'Elige una columna de destino para las notas.',
      'Choose a destination for the notes first.',
    ),
    mail_failed: t(
      'No se pudo enviar el correo. Revisa SMTP y reintenta.',
      'Email failed. Check SMTP and retry.',
    ),
    smtp_unavailable: t('SMTP no está configurado.', 'SMTP is not configured.'),
    google_failed: t('No se pudo verificar tu cuenta de Google.', 'We could not verify your Google account.'),
    google_unavailable: t('No se puede conectar con Google.', 'Cannot reach Google.'),
    guide_unavailable: t(
      'No se pudo iniciar la guía. Puedes abrirla desde Ajustes → Repetir guía.',
      'Couldn’t start the guide. You can open it from Settings → Replay guide.',
    ),
    google_unlinked: t(
      'Usa una invitación o vincula Google desde tu cuenta local.',
      'Use an invitation or link Google from your local account.',
    ),
    email_mismatch: t('El correo verificado no coincide.', 'The verified email does not match.'),
    audio_too_large: t('El audio supera el límite permitido.', 'Audio exceeds the upload limit.'),
    invalid_audio: t(
      'Selecciona un audio MP3, M4A, WAV, WebM, Ogg o FLAC válido.',
      'Select a valid MP3, M4A, WAV, WebM, Ogg or FLAC audio file.',
    ),
    audio_unavailable: t(
      'No se puede validar el audio. Revisa FFmpeg.',
      'Cannot validate audio. Check FFmpeg.',
    ),
    microphone: t(
      'No se pudo grabar. Revisa el permiso del micrófono y HTTPS o sube un archivo.',
      'Could not record. Check microphone permission and HTTPS, or upload a file.',
    ),
    classification_failed: t('No se pudieron separar las ideas.', 'Could not separate these ideas.'),
    transcription_failed: t('No se pudo transcribir el audio.', 'Could not transcribe this audio.'),
    classification_paused: t(
      'La clasificación se pausó por un coste desconocido. Puedes organizar a mano o reintentar cuando el administrador la reanude.',
      'Classification was paused due to an unknown cost. Organize manually or retry after an administrator resumes it.',
    ),
    classification_quota_exceeded: t(
      'Se agotó el presupuesto mensual de clasificación. Organiza a mano o reintenta cuando tengas saldo.',
      'Your monthly classification budget ran out. Organize manually or retry when you have more credit.',
    ),
    transcription_quota_exceeded: t(
      'No quedan suficientes minutos para este audio. Se ha guardado completo y puedes reintentar más adelante.',
      'Not enough transcription time for this recording. The full audio was saved and you can retry later.',
    ),
    transcription_duration_unknown: t(
      'Se guardó el audio, pero no se pudo medir su duración para aplicar la cuota.',
      'The audio was saved, but its duration could not be measured to check your quota.',
    ),
    classification_disabled: t(
      'La clasificación está desactivada para tu cuenta. Puedes organizar a mano.',
      'Classification is off for your account. You can organize manually.',
    ),
    transcription_disabled: t(
      'La transcripción está desactivada para tu cuenta. Se ha guardado el audio.',
      'Transcription is off for your account. The recording was saved.',
    ),
    capture_deleted: t(
      'Este original ya se eliminó. Envía una captura nueva para guardarlo otra vez.',
      'This original was deleted. Send a new capture to save it again.',
    ),
    processing: t(
      'Esta captura ya se está procesando o se ha resuelto.',
      'This capture is already processing or resolved.',
    ),
    provider_unavailable: t('El servicio no está configurado.', 'The service is not configured.'),
    mismatch: t('Las contraseñas no coinciden.', 'Passwords do not match.'),
    offline: t(
      'No hay conexión con Cavilia. Comprueba la red y reintenta.',
      'Unable to reach Cavilia. Check your connection and try again.',
    ),
  }
  return (
    messages[code] ??
    t('No se pudo completar la operación. Vuelve a intentarlo.', 'The operation failed. Please try again.')
  )
}
