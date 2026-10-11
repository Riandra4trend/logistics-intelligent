import 'dart:async';
import 'dart:io' show HandshakeException, HttpException, SocketException;

import 'package:dio/dio.dart';
import 'package:path/path.dart' as p;

import '../config.dart';
import '../util/json.dart';
import 'api_exception.dart';
import 'models.dart';
import 'token_store.dart';

/// HTTP client for the driver endpoints of docs/API.md.
///
/// * `Authorization: Bearer` on every request except login/refresh/public;
/// * on 401 the token is refreshed once (single in-flight refresh shared by
///   all concurrent requests) and the request replayed;
/// * every failure is converted to [ApiException].
class ApiClient {
  ApiClient({
    required String baseUrl,
    required TokenStore tokens,
    required String Function() language,
    Dio? dio,
  })  : _tokens = tokens,
        _language = language,
        _dio = dio ??
            Dio(BaseOptions(
              baseUrl: normalizeBaseUrl(baseUrl),
              connectTimeout: AppConfig.connectTimeout,
              receiveTimeout: AppConfig.receiveTimeout,
              responseType: ResponseType.json,
            )) {
    _dio.interceptors.add(_AuthInterceptor(this));
  }

  final Dio _dio;
  final TokenStore _tokens;
  final String Function() _language;

  /// Called when the refresh token was rejected: the session is over.
  void Function()? onSessionExpired;

  /// Called after each request: whether the server could be reached.
  void Function(bool reachable)? onReachability;

  Future<bool>? _refreshing;

  TokenStore get tokens => _tokens;
  bool get hasSession => _tokens.hasSession;
  String get baseUrl => _dio.options.baseUrl;

  void updateBaseUrl(String url) {
    _dio.options.baseUrl = normalizeBaseUrl(url);
  }

  static String normalizeBaseUrl(String url) {
    String u = url.trim();
    while (u.endsWith('/')) {
      u = u.substring(0, u.length - 1);
    }
    return u;
  }

  static bool isValidBaseUrl(String url) {
    final Uri? u = Uri.tryParse(url.trim());
    return u != null &&
        (u.scheme == 'http' || u.scheme == 'https') &&
        u.host.isNotEmpty;
  }

  // ------------------------------------------------------------------ auth

  /// `POST /auth/login`. Non-driver accounts are refused (their session is
  /// revoked again) with code `not_driver`.
  Future<TokenPair> login(String email, String password) async {
    final TokenPair pair = await _call(() async {
      final Response<dynamic> r = await _dio.post<dynamic>(
        '/auth/login',
        data: <String, dynamic>{'email': email.trim(), 'password': password},
        options: Options(extra: <String, Object?>{'noAuth': true}),
      );
      return TokenPair.fromJson(asMap(r.data));
    });
    if (!pair.user.isDriver) {
      unawaited(_revoke(pair));
      throw const ApiException(statusCode: 403, code: 'not_driver');
    }
    await _tokens.save(pair);
    return pair;
  }

  Future<void> _revoke(TokenPair pair) async {
    try {
      await _dio.post<dynamic>(
        '/auth/logout',
        data: <String, dynamic>{'refresh_token': pair.refreshToken},
        options: Options(
          headers: <String, Object?>{
            'Authorization': 'Bearer ${pair.accessToken}',
          },
          extra: <String, Object?>{'noAuth': true},
        ),
      );
    } on DioException {
      // Best effort only.
    }
  }

  /// `POST /auth/logout` (best effort) and local token removal.
  Future<void> logout() async {
    final String? refreshToken = _tokens.refreshToken;
    if (refreshToken != null) {
      try {
        await _dio.post<dynamic>(
          '/auth/logout',
          data: <String, dynamic>{'refresh_token': refreshToken},
          options: Options(
            extra: <String, Object?>{'noRefresh': true},
            receiveTimeout: const Duration(seconds: 10),
          ),
        );
      } on DioException {
        // Offline or already expired: the local session is cleared anyway.
      }
    }
    await _tokens.clear();
  }

  /// Single in-flight refresh. Returns true when a valid access token is
  /// available afterwards.
  Future<bool> refreshSession({String? staleAccessToken}) {
    final String? current = _tokens.accessToken;
    if (staleAccessToken != null &&
        current != null &&
        current != staleAccessToken) {
      // Another request refreshed the token meanwhile.
      return Future<bool>.value(true);
    }
    return _refreshing ??= _doRefresh().whenComplete(() => _refreshing = null);
  }

  Future<bool> _doRefresh() async {
    final String? refreshToken = _tokens.refreshToken;
    if (refreshToken == null) return false;
    try {
      final Response<dynamic> r = await _dio.post<dynamic>(
        '/auth/refresh',
        data: <String, dynamic>{'refresh_token': refreshToken},
        options: Options(extra: <String, Object?>{'noAuth': true}),
      );
      await _tokens.save(TokenPair.fromJson(asMap(r.data)));
      return true;
    } on DioException catch (e) {
      final int? status = e.response?.statusCode;
      if (status == 401 || status == 403) {
        await _tokens.clear();
        onSessionExpired?.call();
      }
      return false;
    }
  }

  // ---------------------------------------------------------------- driver

  /// `GET /driver/me` as raw JSON (cached for offline starts).
  Future<Map<String, dynamic>> getDriverMeJson() => _call(() async {
        final Response<dynamic> r = await _dio.get<dynamic>('/driver/me');
        return asMap(r.data);
      });

  /// `GET /public/consent/driver?lang=` (no auth).
  Future<ConsentText> getConsentText(String lang) => _call(() async {
        final Response<dynamic> r = await _dio.get<dynamic>(
          '/public/consent/driver',
          queryParameters: <String, dynamic>{'lang': lang},
          options: Options(extra: <String, Object?>{'noAuth': true}),
        );
        return ConsentText.fromJson(asMap(r.data));
      });

  /// `GET /driver/route?date=&since_version=` as raw JSON (cached).
  /// Throws [ApiException] with status 404 / code `no_route` when nothing
  /// is planned.
  Future<Map<String, dynamic>> getRouteJson({int? sinceVersion, String? date}) =>
      _call(() async {
        final Response<dynamic> r = await _dio.get<dynamic>(
          '/driver/route',
          queryParameters: <String, dynamic>{
            if (date != null) 'date': date,
            if (sinceVersion != null) 'since_version': sinceVersion,
          },
        );
        return asMap(r.data);
      });

  /// `POST /driver/events` with ≤ 200 events.
  Future<EventsResponse> postEvents(List<Map<String, dynamic>> events) =>
      _call(() async {
        final Response<dynamic> r = await _dio.post<dynamic>(
          '/driver/events',
          data: <String, dynamic>{'events': events},
        );
        return EventsResponse.fromJson(asMap(r.data));
      });

  /// `POST /driver/pings` with ≤ 500 pings.
  Future<PingsResponse> postPings(List<Map<String, dynamic>> pings) =>
      _call(() async {
        final Response<dynamic> r = await _dio.post<dynamic>(
          '/driver/pings',
          data: <String, dynamic>{'pings': pings},
        );
        return PingsResponse.fromJson(asMap(r.data));
      });

  /// `POST /driver/pod` (multipart). A 401 cannot be replayed automatically
  /// for multipart bodies: the exception then has `authRefreshed == true`
  /// and the caller retries once.
  Future<PodUploadResult> uploadPod({
    required String clientPodId,
    required String stopId,
    required String kind,
    required DateTime takenAt,
    required String filePath,
    double? lat,
    double? lng,
  }) =>
      _call(() async {
        final bool png = kind == PodKind.signature;
        final FormData form = FormData.fromMap(<String, dynamic>{
          'client_pod_id': clientPodId,
          'stop_id': stopId,
          'kind': kind,
          'taken_at': iso(takenAt),
          if (lat != null) 'lat': lat.toString(),
          if (lng != null) 'lng': lng.toString(),
          'file': await MultipartFile.fromFile(
            filePath,
            filename: p.basename(filePath),
            contentType: png
                ? DioMediaType('image', 'png')
                : DioMediaType('image', 'jpeg'),
          ),
        });
        final Response<dynamic> r = await _dio.post<dynamic>(
          '/driver/pod',
          data: form,
          options: Options(
            sendTimeout: AppConfig.uploadTimeout,
            receiveTimeout: AppConfig.uploadTimeout,
          ),
        );
        return PodUploadResult.fromJson(asMap(r.data));
      });

  /// `POST /driver/stops/{id}/contact` → masked-number call / WhatsApp URI.
  Future<ContactResult> contactCustomer(String stopId, String channel) =>
      _call(() async {
        final Response<dynamic> r = await _dio.post<dynamic>(
          '/driver/stops/${Uri.encodeComponent(stopId)}/contact',
          data: <String, dynamic>{'channel': channel},
        );
        return ContactResult.fromJson(asMap(r.data));
      });

  /// `GET /driver/notifications?since=`.
  Future<List<DriverNotification>> getNotifications({DateTime? since}) =>
      _call(() async {
        final Response<dynamic> r = await _dio.get<dynamic>(
          '/driver/notifications',
          queryParameters: <String, dynamic>{
            if (since != null) 'since': iso(since),
          },
        );
        return asList(asMap(r.data)['items'])
            .map((Object? e) => DriverNotification.fromJson(asMap(e)))
            .toList();
      });

  // -------------------------------------------------------------- plumbing

  Future<T> _call<T>(Future<T> Function() request) async {
    try {
      final T result = await request();
      onReachability?.call(true);
      return result;
    } on DioException catch (e) {
      final ApiException ex = _toApiException(e);
      onReachability?.call(!(ex.isNetwork || ex.isTimeout));
      throw ex;
    }
  }

  static ApiException _toApiException(DioException e) {
    final DioExceptionType t = e.type;
    if (t == DioExceptionType.connectionTimeout ||
        t == DioExceptionType.sendTimeout ||
        t == DioExceptionType.receiveTimeout) {
      return ApiException.timeout(e.message);
    }
    if (t == DioExceptionType.connectionError) {
      return ApiException.network(e.message);
    }
    if (t == DioExceptionType.cancel) {
      return const ApiException(code: 'cancelled', isNetwork: true);
    }
    if (t == DioExceptionType.badCertificate) {
      return const ApiException(code: 'bad_certificate', isNetwork: true);
    }
    final Response<dynamic>? response = e.response;
    if (response != null && response.statusCode != null) {
      return _fromResponse(
        response,
        authRefreshed: e.requestOptions.extra['authRefreshed'] == true,
      );
    }
    final Object? inner = e.error;
    if (inner is SocketException ||
        inner is HttpException ||
        inner is HandshakeException) {
      return ApiException.network(inner.toString());
    }
    // Unknown transport problem: treat as network so data is kept/retried.
    return ApiException(code: 'unknown', message: e.message, isNetwork: true);
  }

  static ApiException _fromResponse(Response<dynamic> r,
      {bool authRefreshed = false}) {
    final int? status = r.statusCode;
    final Map<String, dynamic> body = asMap(r.data);
    final Map<String, dynamic>? err = asMapOrNull(body['error']);
    final Object? detail = body['detail']; // FastAPI default error shape
    String code = asString(err?['code']);
    if (code.isEmpty) code = 'http_$status';
    String? message = asStringOrNull(err?['message']);
    if (message == null && detail is String) message = detail;
    return ApiException(
      statusCode: status,
      code: code,
      message: message,
      details: err?['details'] ?? (detail is String ? null : detail),
      authRefreshed: authRefreshed,
    );
  }
}

/// Adds the bearer token / language header and handles 401 → refresh.
class _AuthInterceptor extends Interceptor {
  _AuthInterceptor(this._client);

  final ApiClient _client;

  @override
  void onRequest(RequestOptions options, RequestInterceptorHandler handler) {
    options.headers['Accept-Language'] = _client._language();
    final bool noAuth = options.extra['noAuth'] == true;
    final String? token = _client._tokens.accessToken;
    if (!noAuth && token != null) {
      options.headers['Authorization'] = 'Bearer $token';
    }
    handler.next(options);
  }

  @override
  Future<void> onError(
      DioException err, ErrorInterceptorHandler handler) async {
    final RequestOptions options = err.requestOptions;
    final bool skip = err.response?.statusCode != 401 ||
        options.extra['noAuth'] == true ||
        options.extra['noRefresh'] == true ||
        options.extra['retried'] == true;
    if (skip) {
      handler.next(err);
      return;
    }

    final Object? sent = options.headers['Authorization'];
    final String? staleToken =
        sent is String ? sent.replaceFirst('Bearer ', '') : null;
    final bool refreshed =
        await _client.refreshSession(staleAccessToken: staleToken);
    if (!refreshed) {
      handler.next(err);
      return;
    }

    if (options.data is FormData) {
      // A finalized multipart body cannot be sent twice; let the caller
      // rebuild it (the token is fresh now).
      options.extra['authRefreshed'] = true;
      handler.next(err);
      return;
    }

    try {
      options.extra['retried'] = true;
      final Response<dynamic> response =
          await _client._dio.fetch<dynamic>(options);
      handler.resolve(response);
    } on DioException catch (e) {
      handler.next(e);
    }
  }
}
