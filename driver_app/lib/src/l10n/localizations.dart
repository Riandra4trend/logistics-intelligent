import 'package:flutter/foundation.dart' show SynchronousFuture;
import 'package:flutter/widgets.dart';

import 'strings_en.dart';
import 'strings_id.dart';

/// Every user-visible string. The hand-written tables in strings_id.dart
/// (default) and strings_en.dart map each key to text; placeholders are
/// written as `{name}` and filled by [AppLocalizations.t].
enum Str {
  // general
  appTitle, ok, cancel, close, retry, save, submit, confirm, delete, discard,
  yes, no, loading, refresh, requiredField, optionalField, dismiss, details,
  unknownError, networkError, timeoutError, serverError, sessionExpired,
  notDriverRole, needsOnline, offlineQueued, savedAndSyncing, never, justNow,
  minutesAgo, hoursAgo, startShiftFirst, stopNotInRoute, resetDefault,
  lastErrorLabel,

  // login
  loginTitle, loginSubtitle, email, password, login, invalidCredentials,
  userInactive, emailPasswordRequired, serverSettings, serverUrl,
  serverUrlHint, invalidUrl, serverUrlSaved, demoHint,

  // tabs
  tabRoute, tabMap, tabNotifications, tabMore,

  // duty / shift
  dutyOffDuty, dutyOnDuty, dutyOnBreak, startShift, endShift, startBreak,
  endBreak, breakRest, breakPrayer, breakMeal, chooseBreakKind,
  endShiftConfirmTitle, endShiftConfirmBody, trackingActive, trackingBreak,
  trackingOff, gpsServiceDisabled, gpsPermissionDenied,
  gpsPermissionDeniedForever, openAppSettings, openLocationSettings,
  grantPermission, locationNeededTitle, locationNeededBody, shiftScheduled,
  noShiftToday, shiftStartRejected, shiftResumedFromServer,
  shiftEndedByServer, since, notificationPermissionHint, profileNeedsOnline,
  loadingProfile, trackingNotificationTitle, trackingNotificationText,
  trackingNotificationChannel,

  // consent (UU PDP)
  consentTitle, consentLocationNotice, consentAccept, consentDecline,
  consentRequiredToStart, consentVersion, consentLoadFailed, privacyNotice,
  consentAcceptedVersion,

  // route
  todayRoute, routeVersion, progress, nextStop, etaAt, eta, timeWindow,
  noRouteTitle, noRouteBody, routeNotLoaded, cachedAt, updatedAt,
  vehiclePlate, routeChangedTitle, stopsAdded, stopsRemoved, viewChanges,
  routeChangesTitle, addedStops, removedStops, noExplanation, frozenHint,
  lockedHint, codBadge, allStopsDone, stopsLeft, routeChangedSnack,

  // stop status / kind
  statusPending, statusEnRoute, statusArrived, statusCompleted, statusFailed,
  statusCancelled, statusSkipped, kindDelivery, kindPickup, kindDepotReload,
  kindTransferPickup, kindBreak,

  // stop detail
  stopDetailTitle, customer, phone, address, handlingNotes, items, deadline,
  parcels, weightKg, serviceType, navigate, navigateWith, googleMaps, waze,
  navigationFailed, callCustomer, whatsapp, contactNotAllowed,
  contactNeedsOnline,
  contactFailed, markArrived, markDelivered, markFailed, collectCod,
  markPickedUp, markDeparted, codCollectedLabel, codToCollect, pendingSync,
  slaRisk, stopFinishedDelivered, stopFinishedFailed, arrivedSaved,
  pickedUpSaved, departedSaved, noActionsForStop,

  // proof of delivery
  podTitle, photos, takePhoto, retake, removePhoto, signature, clearSignature,
  signHere, recipientName, recipientRelation, relSelf, relFamily,
  relSecurity, relReceptionist, relNeighbor, relOther, podRequirementHint,
  podRequirementMissing, codSectionTitle, codConfirmCheckbox,
  codConfirmRequired, codMethod, methodCash, methodQris, methodTransfer,
  codAmount, codAmountMismatch, submitDelivery, stampLabel, noLocationFix,
  qualityIssuesTitle, qualityIssuesBody, submitAnyway, checkingQuality,
  discardTitle, discardBody, cameraError, cameraDenied, qualityOk,
  uploadPending,

  // POD quality issues
  qBlurry, qTooDark, qTooBright, qLowResolution, qDuplicatePhoto,
  qBlankSignature, qLocationMismatch,

  // failed delivery
  failTitle, chooseReason, reasonCustomerAbsent, reasonAddressNotFound,
  reasonRefused, reasonWrongAddress, reasonDamaged, reasonUnsafeArea,
  reasonBusinessClosed, reasonCodNotReady, reasonOther, note,
  noteRequiredForOther, optionalPhoto, submitFailure, reasonRequired,

  // COD dialog
  collectCodTitle, amountLabel, invalidAmount, codSaved,

  // incident
  incidentTitle, reportIncident, incidentKind, incVehicleProblem,
  incRoadBlockage, incAccident, incWeather, incOther, description,
  descriptionRequired, canContinue, cannotContinueHint, incidentSent,

  // stop swap
  swapTitle, reorderStops, swapHint, fixedStopsTitle, fixedStopsHint,
  swapReason, swapTraffic, swapCustomerRequest, swapAccess,
  swapLocalKnowledge, swapOther, swapSubmit, swapNoChange, swapSent,
  nothingToReorder, dragToReorder,

  // sync
  syncTitle, syncNow, syncing, pendingEvents, pendingPods, pendingPings,
  lastSync, neverSynced, offline, online, allSynced, syncProblems,
  noProblems, problemRejected, problemConflict, problemPodFailed,
  problemPing, retryUpload, discardPod, discardPodConfirm, conflictNotice,
  rejectedNotice, attempts, nextRetryAt, waitingForPod, syncBlockedHint,
  eventsSection, podsSection, pingsSection, emptyQueue, syncStoppedAuth,
  syncForbidden,

  // event types
  evShiftStart, evShiftEnd, evArrived, evDeparted, evPickedUp, evDelivered,
  evFailed, evCodCollected, evBreakStart, evBreakEnd, evIncident, evStopSwap,

  // notifications
  notificationsTitle, noNotifications, markAllRead,

  // settings
  settingsTitle, account, language, langIndonesian, langEnglish,
  mapStyleUrl, syncQueue, privacy, permissions, locationPermission,
  notificationPermission, permissionGranted, permissionDenied, appVersion,
  logout, logoutConfirmTitle, logoutConfirmBody, logoutOnDutyBody,
  logoutUnsyncedTitle, logoutUnsyncedBody, logoutAnyway, loggingOut,
  serverChangeWarning,

  // map
  mapNoRoute, fitRoute, myLocation, mapLoadFailed,
}

/// Localized strings for one language ('id' or 'en').
///
/// Usable without a BuildContext (e.g. for the tracking notification text):
/// `AppLocalizations('id').t(Str.trackingNotificationTitle)`.
class AppLocalizations {
  AppLocalizations(String languageCode)
      : languageCode = languageCode == 'en' ? 'en' : 'id';

  final String languageCode;

  static const List<Locale> supportedLocales = <Locale>[
    Locale('id'),
    Locale('en'),
  ];

  static const LocalizationsDelegate<AppLocalizations> delegate =
      _AppLocalizationsDelegate();

  static AppLocalizations of(BuildContext context) =>
      Localizations.of<AppLocalizations>(context, AppLocalizations) ??
      AppLocalizations('id');

  Map<Str, String> get _table => languageCode == 'en' ? stringsEn : stringsId;

  /// Looks up [key] and replaces `{placeholders}` with [args].
  String t(Str key, [Map<String, Object?> args = const <String, Object?>{}]) {
    String value = _table[key] ?? stringsId[key] ?? key.name;
    args.forEach((String name, Object? v) {
      value = value.replaceAll('{$name}', v == null ? '' : v.toString());
    });
    return value;
  }

  // ------------------------------------------------ contract value labels

  String _label(Map<String, Str> table, String value) {
    final Str? key = table[value];
    return key == null ? value : t(key);
  }

  String stopStatus(String value) => _label(_stopStatus, value);
  String stopKind(String value) => _label(_stopKind, value);
  String failureReason(String value) => _label(_failureReason, value);
  String relation(String value) => _label(_relation, value);
  String codMethod(String value) => _label(_codMethod, value);
  String breakKind(String value) => _label(_breakKind, value);
  String incidentKind(String value) => _label(_incidentKind, value);
  String swapReason(String value) => _label(_swapReason, value);
  String qualityIssue(String value) => _label(_quality, value);
  String eventType(String value) => _label(_eventType, value);

  static const Map<String, Str> _stopStatus = <String, Str>{
    'pending': Str.statusPending,
    'en_route': Str.statusEnRoute,
    'arrived': Str.statusArrived,
    'completed': Str.statusCompleted,
    'failed': Str.statusFailed,
    'cancelled': Str.statusCancelled,
    'skipped': Str.statusSkipped,
  };

  static const Map<String, Str> _stopKind = <String, Str>{
    'delivery': Str.kindDelivery,
    'pickup': Str.kindPickup,
    'depot_reload': Str.kindDepotReload,
    'transfer_pickup': Str.kindTransferPickup,
    'break': Str.kindBreak,
  };

  static const Map<String, Str> _failureReason = <String, Str>{
    'customer_absent': Str.reasonCustomerAbsent,
    'address_not_found': Str.reasonAddressNotFound,
    'refused': Str.reasonRefused,
    'wrong_address': Str.reasonWrongAddress,
    'damaged': Str.reasonDamaged,
    'unsafe_area': Str.reasonUnsafeArea,
    'business_closed': Str.reasonBusinessClosed,
    'cod_not_ready': Str.reasonCodNotReady,
    'other': Str.reasonOther,
  };

  static const Map<String, Str> _relation = <String, Str>{
    'self': Str.relSelf,
    'family': Str.relFamily,
    'security': Str.relSecurity,
    'receptionist': Str.relReceptionist,
    'neighbor': Str.relNeighbor,
    'other': Str.relOther,
  };

  static const Map<String, Str> _codMethod = <String, Str>{
    'cash': Str.methodCash,
    'qris': Str.methodQris,
    'transfer': Str.methodTransfer,
  };

  static const Map<String, Str> _breakKind = <String, Str>{
    'rest': Str.breakRest,
    'prayer': Str.breakPrayer,
    'meal': Str.breakMeal,
  };

  static const Map<String, Str> _incidentKind = <String, Str>{
    'vehicle_problem': Str.incVehicleProblem,
    'road_blockage': Str.incRoadBlockage,
    'accident': Str.incAccident,
    'weather': Str.incWeather,
    'other': Str.incOther,
  };

  static const Map<String, Str> _swapReason = <String, Str>{
    'traffic': Str.swapTraffic,
    'customer_request': Str.swapCustomerRequest,
    'access': Str.swapAccess,
    'local_knowledge': Str.swapLocalKnowledge,
    'other': Str.swapOther,
  };

  static const Map<String, Str> _quality = <String, Str>{
    'blurry': Str.qBlurry,
    'too_dark': Str.qTooDark,
    'too_bright': Str.qTooBright,
    'low_resolution': Str.qLowResolution,
    'duplicate_photo': Str.qDuplicatePhoto,
    'blank_signature': Str.qBlankSignature,
    'location_mismatch': Str.qLocationMismatch,
  };

  static const Map<String, Str> _eventType = <String, Str>{
    'shift_start': Str.evShiftStart,
    'shift_end': Str.evShiftEnd,
    'arrived': Str.evArrived,
    'departed': Str.evDeparted,
    'picked_up': Str.evPickedUp,
    'delivered': Str.evDelivered,
    'failed': Str.evFailed,
    'cod_collected': Str.evCodCollected,
    'break_start': Str.evBreakStart,
    'break_end': Str.evBreakEnd,
    'incident': Str.evIncident,
    'stop_swap': Str.evStopSwap,
  };
}

class _AppLocalizationsDelegate
    extends LocalizationsDelegate<AppLocalizations> {
  const _AppLocalizationsDelegate();

  @override
  bool isSupported(Locale locale) =>
      locale.languageCode == 'id' || locale.languageCode == 'en';

  @override
  Future<AppLocalizations> load(Locale locale) =>
      SynchronousFuture<AppLocalizations>(
          AppLocalizations(locale.languageCode));

  @override
  bool shouldReload(_AppLocalizationsDelegate old) => false;
}

/// `context.tr(Str.login)` / `context.l10n.stopStatus('arrived')`.
extension L10nContext on BuildContext {
  AppLocalizations get l10n => AppLocalizations.of(this);

  String tr(Str key, [Map<String, Object?> args = const <String, Object?>{}]) =>
      AppLocalizations.of(this).t(key, args);
}
