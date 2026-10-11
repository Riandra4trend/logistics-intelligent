/// Compile-time defaults and tuning knobs for the driver app.
///
/// Everything that influences battery use (GPS cadence, upload batching,
/// polling) is collected here so it can be tuned in one place.
class AppConfig {
  AppConfig._();

  /// Keep in sync with `version:` in pubspec.yaml.
  static const String appVersion = '1.0.0+1';

  /// Android emulator alias for the host machine's localhost.
  static const String defaultBaseUrl = 'http://10.0.2.2:8000/api/v1';
  static const String defaultMapStyleUrl =
      'https://tiles.openfreemap.org/styles/liberty';
  static const String defaultLanguage = 'id';
  static const List<String> supportedLanguages = <String>['id', 'en'];

  // ---------------------------------------------------------------- network
  static const Duration connectTimeout = Duration(seconds: 10);
  static const Duration receiveTimeout = Duration(seconds: 30);
  static const Duration uploadTimeout = Duration(seconds: 90);

  // ------------------------------------------------- polling (foreground)
  /// Route + notifications refresh while the app is visible and online.
  static const Duration routeRefreshInterval = Duration(seconds: 60);

  // ------------------------------------------------------------------ sync
  /// Housekeeping tick of the sync service (cheap when nothing is queued).
  static const Duration syncTick = Duration(seconds: 30);

  /// Contract limit for `POST /driver/events`.
  static const int maxEventsPerBatch = 200;

  /// Contract limit for `POST /driver/pings`.
  static const int maxPingsPerBatch = 500;

  /// Pings are uploaded when this many are queued ...
  static const int pingBatchThreshold = 20;

  /// ... or when the oldest queued ping is this old.
  static const Duration pingBatchMaxAge = Duration(seconds: 60);

  /// Hard cap of the local ping queue (oldest are dropped beyond it).
  static const int maxQueuedPings = 5000;

  static const Duration backoffBase = Duration(seconds: 5);
  static const Duration backoffMax = Duration(minutes: 10);

  /// Uploaded POD files are kept this long (thumbnails on screen), then
  /// deleted together with their outbox row.
  static const Duration uploadedPodRetention = Duration(hours: 1);

  // -------------------------------------------------------------- location
  static const int defaultPingIntervalS = 20;
  static const int minPingIntervalS = 15;
  static const int maxPingIntervalS = 30;

  /// Much lower cadence while the driver is on a break.
  static const int breakPingIntervalS = 120;
  static const int onDutyDistanceFilterM = 10;
  static const int onBreakDistanceFilterM = 50;

  /// When stationary (no fix delivered because of the distance filter) a
  /// heartbeat ping re-sends the last fix so dispatch does not see the
  /// vehicle as offline.
  static const Duration heartbeatOnDuty = Duration(seconds: 60);
  static const Duration heartbeatOnBreak = Duration(minutes: 5);
  static const Duration maxHeartbeatFixAge = Duration(minutes: 10);

  /// Fixes less accurate than this are not queued (the server rejects
  /// pings with `accuracy_m > 500`).
  static const double maxPingAccuracyM = 500;

  /// `PingIn.speed_mps` is validated as 0..120 by the server; a GPS glitch
  /// outside that range would fail the whole batch, so it is omitted.
  static const double maxPingSpeedMps = 120;

  /// A partial wake lock keeps the CPU awake for the whole shift and costs
  /// several percent of battery; fused-location callbacks wake the CPU anyway.
  static const bool trackingWakeLock = false;

  // ------------------------------------------------------- proof of delivery
  static const double podMaxDimension = 1600;
  static const int podImageQuality = 70;
  static const int maxPodPhotos = 3;

  /// How long the POD screen waits for quality feedback before submitting.
  static const Duration podQualityWait = Duration(seconds: 15);

  static int clampPingInterval(int seconds) {
    if (seconds < minPingIntervalS) return minPingIntervalS;
    if (seconds > maxPingIntervalS) return maxPingIntervalS;
    return seconds;
  }
}
