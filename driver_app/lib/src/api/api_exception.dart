/// Error raised by [ApiClient] for every failed request.
///
/// Mirrors the contract's `ApiError { error: { code, message, details } }`
/// and adds transport-level information (network down, timeout).
class ApiException implements Exception {
  const ApiException({
    required this.code,
    this.statusCode,
    this.message,
    this.details,
    this.isNetwork = false,
    this.isTimeout = false,
    this.authRefreshed = false,
  });

  const ApiException.network([String? message])
      : this(code: 'network_error', message: message, isNetwork: true);

  const ApiException.timeout([String? message])
      : this(code: 'timeout', message: message, isTimeout: true);

  /// Machine code from the server (`not_found`, `no_route`,
  /// `contact_not_allowed`, ...) or a client code (`network_error`,
  /// `timeout`, `cancelled`, `bad_response`).
  final String code;
  final int? statusCode;

  /// Localized message from the server (Accept-Language), if any.
  final String? message;
  final Object? details;
  final bool isNetwork;
  final bool isTimeout;

  /// True when the request failed with 401, the token was refreshed
  /// successfully but the request could not be replayed automatically
  /// (multipart bodies). The caller should simply retry.
  final bool authRefreshed;

  bool get isUnauthorized => statusCode == 401;
  bool get isForbidden => statusCode == 403;
  bool get isNotFound => statusCode == 404;

  /// Worth retrying later without changing the request.
  bool get isTransient {
    if (isNetwork || isTimeout) return true;
    final int? s = statusCode;
    if (s == null) return true;
    return s == 408 || s == 425 || s == 429 || s >= 500;
  }

  @override
  String toString() =>
      'ApiException($statusCode, $code${message == null ? '' : ': $message'})';
}
