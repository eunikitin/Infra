export const pkiDirectory = 'data/pki'
export const rootCaLockPath = `${pkiDirectory}/.root-ca.lock`
export const recoveryRootPath = 'secrets/pki/root-ca-recovery.pem'
const rootTrustDirectory = `${pkiDirectory}/trust`
export const rootCaPemPath = `${rootTrustDirectory}/root_ca.crt`
export const rootCaDerPath = `${rootTrustDirectory}/root_ca.cer`
export const caBundlePath = `${rootTrustDirectory}/ca-bundle.crt`
export const rootCaFingerprintPath = `${rootTrustDirectory}/root_ca.sha256`
export const nginxTlsPath = `${pkiDirectory}/tls/nginx.pem`
export const nginxTlsGenerationPath = `${pkiDirectory}/tls/generation`

export const pkiNamespace = 'infra'
export const issuerConfigPath = 'pki/config/issuers'
export const issuersPath = 'pki/issuers'
export const issuerPath = 'pki/issuer'
export const keysPath = 'pki/keys'
export const importIssuerPath = `${issuersPath}/import/bundle`
export const signNginxPath = 'pki/sign/nginx'
