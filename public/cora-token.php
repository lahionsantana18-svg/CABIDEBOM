<?php
declare(strict_types=1);

/**
 * Helper e proxy seguro server-to-server para a API do Banco Cora (Integração Direta / mTLS).
 *
 * IMPORTANTE DE SEGURANÇA:
 * - Os arquivos certificate.pem e private-key.key ficam FORA de public_html (../cora_chaves/).
 * - Este arquivo NUNCA devolve o access_token em respostas HTTP para navegadores.
 * - O acesso HTTP direto é bloqueado com 403, exceto para chamadas server-to-server
 *   autenticadas com o header X-Cora-Proxy-Secret (configurado em ../cora_chaves/config.php
 *   ou na variável de ambiente CORA_PROXY_SECRET).
 * - Também pode ser incluído por outros scripts PHP no servidor via require_once
 *   para usar cora_get_access_token() e cora_api_request().
 */

ini_set('display_errors', '0');

function cora_keys_dir(): string
{
    return dirname(__DIR__) . '/cora_chaves';
}

function cora_load_config(): array
{
    $fileCfg = [];
    $cfgPath = cora_keys_dir() . '/config.php';
    if (is_file($cfgPath) && is_readable($cfgPath)) {
        $loaded = require $cfgPath;
        if (is_array($loaded)) {
            $fileCfg = $loaded;
        }
    }

    $envRaw = strtolower(trim((string) (getenv('CORA_ENV') ?: ($fileCfg['env'] ?? 'production'))));
    $env = ($envRaw === 'stage' || $envRaw === 'sandbox') ? 'stage' : 'production';

    $baseUrl = $env === 'stage'
        ? 'https://matls-clients.api.stage.cora.com.br'
        : 'https://matls-clients.api.cora.com.br';

    $clientId = trim((string) (getenv('CORA_CLIENT_ID') ?: ($fileCfg['client_id'] ?? '')));
    $proxySecret = trim((string) (getenv('CORA_PROXY_SECRET') ?: ($fileCfg['proxy_secret'] ?? '')));

    $certPath = trim((string) (getenv('CORA_CERT_PATH') ?: ($fileCfg['cert_path'] ?? (cora_keys_dir() . '/certificate.pem'))));
    $keyPath = trim((string) (getenv('CORA_KEY_PATH') ?: ($fileCfg['key_path'] ?? (cora_keys_dir() . '/private-key.key'))));

    return [
        'env' => $env,
        'base_url' => $baseUrl,
        'client_id' => $clientId,
        'proxy_secret' => $proxySecret,
        'cert_path' => $certPath,
        'key_path' => $keyPath,
        'cache_path' => cora_keys_dir() . '/.cora_token_cache_' . $env . '.json',
    ];
}

function cora_validate_config(array $cfg): array
{
    $missing = [];
    if ($cfg['client_id'] === '') {
        $missing[] = 'CORA_CLIENT_ID';
    }
    if (!is_file($cfg['cert_path']) || !is_readable($cfg['cert_path'])) {
        $missing[] = 'certificate.pem';
    }
    if (!is_file($cfg['key_path']) || !is_readable($cfg['key_path'])) {
        $missing[] = 'private-key.key';
    }
    return $missing;
}

function cora_mtls_curl(
    string $url,
    string $method,
    array $headers,
    ?string $body,
    array $cfg
): array {
    if (stripos($url, 'https://') !== 0) {
        throw new RuntimeException('A API da Cora exige HTTPS.');
    }

    $ch = curl_init($url);
    if ($ch === false) {
        throw new RuntimeException('Falha ao inicializar cURL.');
    }

    $opts = [
        CURLOPT_CUSTOMREQUEST => strtoupper($method),
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CONNECTTIMEOUT => 10,
        CURLOPT_TIMEOUT => 20,
        CURLOPT_SSLCERT => $cfg['cert_path'],
        CURLOPT_SSLKEY => $cfg['key_path'],
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_SSL_VERIFYHOST => 2,
        CURLOPT_SSLVERSION => CURL_SSLVERSION_TLSv1_2,
        CURLOPT_HTTPHEADER => $headers,
    ];

    if ($body !== null) {
        $opts[CURLOPT_POSTFIELDS] = $body;
    }

    curl_setopt_array($ch, $opts);
    $rawBody = curl_exec($ch);
    $httpCode = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    $curlErr = curl_error($ch);
    curl_close($ch);

    if ($rawBody === false) {
        throw new RuntimeException('Erro de comunicação mTLS com a Cora.');
    }

    $decoded = null;
    if ($rawBody !== '') {
        $json = json_decode((string) $rawBody, true);
        if (json_last_error() === JSON_ERROR_NONE && is_array($json)) {
            $decoded = $json;
        }
    }

    return [
        'status' => $httpCode,
        'ok' => $httpCode >= 200 && $httpCode < 300,
        'json' => $decoded,
        'curl_error' => $curlErr,
    ];
}

/**
 * Obtém (e mantém em cache fora da public_html) o access_token mTLS da Cora.
 * Use exclusivamente no servidor PHP — nunca retorne este valor para o navegador.
 */
function cora_get_access_token(bool $forceRefresh = false): string
{
    $cfg = cora_load_config();
    $missing = cora_validate_config($cfg);
    if (!empty($missing)) {
        throw new RuntimeException('Configuração da Cora incompleta no servidor.');
    }

    if (!$forceRefresh && is_file($cfg['cache_path']) && is_readable($cfg['cache_path'])) {
        $rawCache = @file_get_contents($cfg['cache_path']);
        if (is_string($rawCache) && $rawCache !== '') {
            $cached = json_decode($rawCache, true);
            if (
                is_array($cached) &&
                !empty($cached['access_token']) &&
                isset($cached['expires_at']) &&
                (int) $cached['expires_at'] > time()
            ) {
                return (string) $cached['access_token'];
            }
        }
    }

    $formBody = http_build_query([
        'grant_type' => 'client_credentials',
        'client_id' => $cfg['client_id'],
    ]);

    $resp = cora_mtls_curl(
        $cfg['base_url'] . '/token',
        'POST',
        [
            'Content-Type: application/x-www-form-urlencoded',
            'Accept: application/json',
        ],
        $formBody,
        $cfg
    );

    if (!$resp['ok'] || empty($resp['json']['access_token'])) {
        throw new RuntimeException('Falha ao obter token na API da Cora (HTTP ' . $resp['status'] . ').');
    }

    $token = (string) $resp['json']['access_token'];
    $expiresIn = (int) ($resp['json']['expires_in'] ?? 3600);
    $expiresAt = time() + max(30, $expiresIn - 60);

    $cachePayload = json_encode([
        'access_token' => $token,
        'expires_at' => $expiresAt,
    ]);
    if (is_string($cachePayload)) {
        @file_put_contents($cfg['cache_path'], $cachePayload, LOCK_EX);
        @chmod($cfg['cache_path'], 0600);
    }

    return $token;
}

/**
 * Executa chamadas autenticadas à API /v2/invoices da Cora via mTLS no servidor.
 */
function cora_api_request(
    string $method,
    string $path,
    ?array $payload = null,
    ?string $idempotencyKey = null
): array {
    $allowedPath = ($path === '/v2/invoices')
        || (preg_match('#^/v2/invoices/[a-zA-Z0-9_-]{6,120}$#', $path) === 1);
    if (!$allowedPath) {
        throw new InvalidArgumentException('Rota Cora não permitida.');
    }

    $cfg = cora_load_config();
    $upperMethod = strtoupper($method);
    $bodyStr = $payload !== null ? json_encode($payload, JSON_UNESCAPED_UNICODE) : null;
    if ($payload !== null && $bodyStr === false) {
        throw new RuntimeException('Falha ao codificar payload JSON.');
    }

    $doRequest = function (string $token) use ($cfg, $upperMethod, $path, $bodyStr, $idempotencyKey): array {
        $headers = [
            'Authorization: Bearer ' . $token,
            'Accept: application/json',
        ];
        if ($bodyStr !== null) {
            $headers[] = 'Content-Type: application/json';
        }
        if ($idempotencyKey !== null && $idempotencyKey !== '') {
            $headers[] = 'Idempotency-Key: ' . $idempotencyKey;
        }
        return cora_mtls_curl(
            $cfg['base_url'] . $path,
            $upperMethod,
            $headers,
            $bodyStr,
            $cfg
        );
    };

    $token = cora_get_access_token(false);
    $resp = $doRequest($token);
    if ($resp['status'] === 401) {
        $token = cora_get_access_token(true);
        $resp = $doRequest($token);
    }

    return $resp;
}

// ---------- Execução direta via HTTP (proxy server-to-server autenticado) ----------
if (realpath(__FILE__) === realpath((string) ($_SERVER['SCRIPT_FILENAME'] ?? ''))) {
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store, private');
    header('X-Content-Type-Options: nosniff');

    $cfg = cora_load_config();
    $suppliedSecret = trim((string) ($_SERVER['HTTP_X_CORA_PROXY_SECRET'] ?? ''));

    // Bloqueia qualquer acesso direto de navegador ou chamada sem o segredo compartilhado
    if (
        strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? '')) !== 'POST' ||
        $cfg['proxy_secret'] === '' ||
        $suppliedSecret === '' ||
        !hash_equals($cfg['proxy_secret'], $suppliedSecret)
    ) {
        http_response_code(403);
        echo json_encode(['error' => 'Acesso negado.']);
        exit;
    }

    $rawInput = (string) file_get_contents('php://input');
    $input = json_decode($rawInput, true);
    if (!is_array($input)) {
        http_response_code(400);
        echo json_encode(['error' => 'JSON inválido.']);
        exit;
    }

    $action = (string) ($input['action'] ?? '');

    try {
        if ($action === 'status') {
            $missing = cora_validate_config($cfg);
            $tokenOk = false;
            if (empty($missing)) {
                cora_get_access_token(false);
                $tokenOk = true;
            }
            // Retorna apenas booleanos e ambiente — NUNCA o access_token!
            echo json_encode([
                'ok' => true,
                'configured' => empty($missing),
                'env' => $cfg['env'],
                'tokenOk' => $tokenOk,
                'missing' => $missing,
            ]);
            exit;
        }

        if ($action === 'create_invoice') {
            $payload = $input['payload'] ?? null;
            if (!is_array($payload)) {
                http_response_code(400);
                echo json_encode(['error' => 'Payload de cobrança ausente.']);
                exit;
            }
            $idem = trim((string) ($input['idempotencyKey'] ?? ''));
            if ($idem === '' || preg_match('/^[a-zA-Z0-9_-]{8,100}$/', $idem) !== 1) {
                $idem = sprintf(
                    '%04x%04x-%04x-%04x-%04x-%04x%04x%04x',
                    random_int(0, 0xffff),
                    random_int(0, 0xffff),
                    random_int(0, 0xffff),
                    random_int(0, 0x0fff) | 0x4000,
                    random_int(0, 0x3fff) | 0x8000,
                    random_int(0, 0xffff),
                    random_int(0, 0xffff),
                    random_int(0, 0xffff)
                );
            }
            $resp = cora_api_request('POST', '/v2/invoices', $payload, $idem);
            http_response_code($resp['status'] > 0 ? $resp['status'] : 502);
            echo json_encode($resp['json'] ?? ['error' => 'Resposta inválida da Cora.']);
            exit;
        }

        if ($action === 'get_invoice') {
            $invoiceId = trim((string) ($input['invoiceId'] ?? ''));
            if (preg_match('/^[a-zA-Z0-9_-]{6,120}$/', $invoiceId) !== 1) {
                http_response_code(400);
                echo json_encode(['error' => 'ID de cobrança inválido.']);
                exit;
            }
            $resp = cora_api_request('GET', '/v2/invoices/' . $invoiceId);
            http_response_code($resp['status'] > 0 ? $resp['status'] : 502);
            echo json_encode($resp['json'] ?? ['error' => 'Resposta inválida da Cora.']);
            exit;
        }

        // Qualquer outra ação (ex: tentar pedir token diretamente) é recusada
        http_response_code(403);
        echo json_encode(['error' => 'Ação não permitida.']);
    } catch (Throwable $e) {
        http_response_code(502);
        echo json_encode(['error' => 'Erro ao comunicar com a API da Cora.']);
    }
}
