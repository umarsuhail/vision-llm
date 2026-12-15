/** Camera / microphone access helpers. Kept apart so a microphone problem never blocks the camera. */

/** Constraint sets tried in order; later ones are more permissive for cameras that reject the first. */
const cameraAttempts = (): MediaTrackConstraints[] => [
  { width: { ideal: window.innerWidth }, height: { ideal: window.innerHeight } },
  { width: { ideal: 1280 }, height: { ideal: 720 } },
  {}
];

/** Errors where trying looser constraints cannot help. */
const FATAL_CAMERA_ERRORS = new Set(['NotAllowedError', 'SecurityError', 'NotFoundError', 'DevicesNotFoundError']);

/** Opens a camera (video only), falling back to looser constraints when the device refuses. */
const openWith = async (device: MediaTrackConstraints): Promise<MediaStream> => {
  let lastError: unknown;
  for (const video of cameraAttempts()) {
    try {
      return await navigator.mediaDevices.getUserMedia({ video: { ...video, ...device }, audio: false });
    } catch (error) {
      lastError = error;
      if (FATAL_CAMERA_ERRORS.has((error as Error).name)) break;
    }
  }
  throw lastError;
};

/** Refusals that another camera cannot fix: trying the default camera would only ask again. */
const PERMISSION_ERRORS = new Set(['NotAllowedError', 'SecurityError']);

/**
 * Opens the camera chosen in Settings (`deviceId`), or the browser's default when none is chosen.
 * If the chosen camera cannot be opened (unplugged, in use), the default camera is used instead and
 * `fellBack` says so; a refused permission is passed on, since another camera would not help.
 */
export const openCamera = async (deviceId = ''): Promise<{ stream: MediaStream; fellBack: boolean }> => {
  if (!deviceId) return { stream: await openWith({}), fellBack: false };
  try {
    return { stream: await openWith({ deviceId: { exact: deviceId } }), fellBack: false };
  } catch (error) {
    if (PERMISSION_ERRORS.has((error as Error).name)) throw error;
    return { stream: await openWith({}), fellBack: true };
  }
};

/** The cameras on this device, for the Settings list. Names are only known after camera access. */
export const listCameras = async (): Promise<Array<{ deviceId: string; label: string }>> => {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices
    .filter((device) => device.kind === 'videoinput')
    .map((device, index) => ({ deviceId: device.deviceId, label: device.label || `Camera ${index + 1}` }));
};

/** Asks for microphone permission only; speech recognition records on its own, so the track is released. */
export const requestMicrophone = async (): Promise<boolean> => {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((track) => track.stop());
    return true;
  } catch {
    return false;
  }
};

export const CAMERA_UNSUPPORTED_MESSAGE =
  'The camera needs a secure connection. Open the app over https:// or on localhost.';

/** A message the user can act on, instead of the browser's technical error text. */
export const describeCameraError = (error: unknown): string => {
  switch ((error as Error)?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Camera access is blocked. Allow the camera in the browser address bar, then try again.';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'No camera was found on this device.';
    case 'NotReadableError':
    case 'AbortError':
      return 'The camera is in use by another app or tab. Close it, then try again.';
    case 'OverconstrainedError':
      return 'The camera does not support the requested settings.';
    default:
      return (error as Error)?.message || 'Could not start the camera.';
  }
};
