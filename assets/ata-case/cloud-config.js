// Public configuration only. Never put a service_role / sb_secret key here.
// Native builds replace this with the validated bundled cloud-config.json.
window.ATA_CLOUD_CONFIG = window.ATA_NATIVE?.cloudConfig || window.ATA_CLOUD_CONFIG || {
  environment: window.ATA_NATIVE?.environment || 'development', url: '', anonKey: ''
};
