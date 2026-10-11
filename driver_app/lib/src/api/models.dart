// Contract types from docs/API.md (sections 1, 2, 4, 6 and 7).
//
// JSON keys are snake_case exactly as in the contract. All timestamps are
// parsed to UTC DateTime; the UI converts to device local time for display.

import '../util/json.dart';

// ---------------------------------------------------------------- constants

/// `StopStatus` (API.md section 4).
abstract final class StopStatus {
  static const String pending = 'pending';
  static const String enRoute = 'en_route';
  static const String arrived = 'arrived';
  static const String completed = 'completed';
  static const String failed = 'failed';
  static const String cancelled = 'cancelled';
  static const String skipped = 'skipped';

  static const Set<String> remaining = <String>{pending, enRoute, arrived};
  static const Set<String> finished = <String>{completed, failed, skipped};
}

/// `StopKind` (API.md section 4).
abstract final class StopKind {
  static const String delivery = 'delivery';
  static const String pickup = 'pickup';
  static const String depotReload = 'depot_reload';
  static const String transferPickup = 'transfer_pickup';
  static const String breakStop = 'break';

  /// Kinds that represent customer work and count towards progress.
  static const Set<String> customerWork = <String>{
    delivery,
    pickup,
    transferPickup,
  };
}

/// `DriverEventType` (API.md section 7).
abstract final class EventType {
  static const String shiftStart = 'shift_start';
  static const String shiftEnd = 'shift_end';
  static const String arrived = 'arrived';
  static const String departed = 'departed';
  static const String pickedUp = 'picked_up';
  static const String delivered = 'delivered';
  static const String failed = 'failed';
  static const String codCollected = 'cod_collected';
  static const String breakStart = 'break_start';
  static const String breakEnd = 'break_end';
  static const String incident = 'incident';
  static const String stopSwap = 'stop_swap';
}

/// `FailureReason` (API.md section 7).
abstract final class FailureReasons {
  static const String other = 'other';
  static const List<String> all = <String>[
    'customer_absent',
    'address_not_found',
    'refused',
    'wrong_address',
    'damaged',
    'unsafe_area',
    'business_closed',
    'cod_not_ready',
    other,
  ];
}

/// `delivered.payload.recipient_relation` values.
abstract final class RecipientRelations {
  static const List<String> all = <String>[
    'self',
    'family',
    'security',
    'receptionist',
    'neighbor',
    'other',
  ];
}

/// `cod_collected.payload.method` values.
abstract final class CodMethods {
  static const List<String> all = <String>['cash', 'qris', 'transfer'];
}

/// `break_start.payload.kind` values.
abstract final class BreakKinds {
  static const List<String> all = <String>['rest', 'prayer', 'meal'];
}

/// `incident.payload.kind` values.
abstract final class IncidentKinds {
  static const String other = 'other';
  static const List<String> all = <String>[
    'vehicle_problem',
    'road_blockage',
    'accident',
    'weather',
    other,
  ];
}

/// `stop_swap.payload.reason_code` values.
abstract final class SwapReasons {
  static const String other = 'other';
  static const List<String> all = <String>[
    'traffic',
    'customer_request',
    'access',
    'local_knowledge',
    other,
  ];
}

/// POD kinds for `POST /driver/pod` and `DriverStop.requires_pod`.
abstract final class PodKind {
  static const String photo = 'photo';
  static const String signature = 'signature';
  static const String recipientName = 'recipient_name';
}

/// `DriverEventResult.status`.
abstract final class EventResultStatus {
  static const String accepted = 'accepted';
  static const String duplicate = 'duplicate';
  static const String rejected = 'rejected';
  static const String conflict = 'conflict';
}

// ------------------------------------------------------------------ common

class GeoPoint {
  const GeoPoint(this.lat, this.lng);

  factory GeoPoint.fromJson(Map<String, dynamic> json) =>
      GeoPoint(asDouble(json['lat']), asDouble(json['lng']));

  static GeoPoint? maybe(Object? json) {
    final Map<String, dynamic>? map = asMapOrNull(json);
    if (map == null || map['lat'] == null || map['lng'] == null) return null;
    return GeoPoint.fromJson(map);
  }

  final double lat;
  final double lng;

  Map<String, dynamic> toJson() => <String, dynamic>{'lat': lat, 'lng': lng};

  @override
  bool operator ==(Object other) =>
      other is GeoPoint && other.lat == lat && other.lng == lng;

  @override
  int get hashCode => Object.hash(lat, lng);

  @override
  String toString() => '${lat.toStringAsFixed(5)}, ${lng.toStringAsFixed(5)}';
}

// -------------------------------------------------------------------- auth

class User {
  const User({
    required this.id,
    required this.email,
    required this.name,
    required this.role,
    this.depotIds = const <String>[],
    this.driverId,
    this.locale = 'id',
    this.isActive = true,
    this.createdAt,
  });

  factory User.fromJson(Map<String, dynamic> json) => User(
        id: asString(json['id']),
        email: asString(json['email']),
        name: asString(json['name']),
        role: asString(json['role']),
        depotIds: asStringList(json['depot_ids']),
        driverId: asStringOrNull(json['driver_id']),
        locale: asString(json['locale'], 'id'),
        isActive: asBool(json['is_active'], true),
        createdAt: asDateTimeOrNull(json['created_at']),
      );

  final String id;
  final String email;
  final String name;
  final String role;
  final List<String> depotIds;
  final String? driverId;
  final String locale;
  final bool isActive;
  final DateTime? createdAt;

  bool get isDriver => role == 'driver';

  Map<String, dynamic> toJson() => <String, dynamic>{
        'id': id,
        'email': email,
        'name': name,
        'role': role,
        'depot_ids': depotIds,
        'driver_id': driverId,
        'locale': locale,
        'is_active': isActive,
        'created_at': isoOrNull(createdAt),
      };
}

class TokenPair {
  const TokenPair({
    required this.accessToken,
    required this.refreshToken,
    required this.tokenType,
    required this.expiresIn,
    required this.user,
  });

  factory TokenPair.fromJson(Map<String, dynamic> json) => TokenPair(
        accessToken: asString(json['access_token']),
        refreshToken: asString(json['refresh_token']),
        tokenType: asString(json['token_type'], 'bearer'),
        expiresIn: asInt(json['expires_in']),
        user: User.fromJson(asMap(json['user'])),
      );

  final String accessToken;
  final String refreshToken;
  final String tokenType;
  final int expiresIn;
  final User user;
}

// ------------------------------------------------------------- master data

class BreakRule {
  const BreakRule({
    required this.name,
    required this.earliestStart,
    required this.latestEnd,
    required this.durationMin,
    required this.weekdays,
  });

  factory BreakRule.fromJson(Map<String, dynamic> json) => BreakRule(
        name: asString(json['name']),
        earliestStart: asString(json['earliest_start']),
        latestEnd: asString(json['latest_end']),
        durationMin: asInt(json['duration_min']),
        weekdays: asStringList(json['weekdays']),
      );

  final String name;
  final String earliestStart;
  final String latestEnd;
  final int durationMin;
  final List<String> weekdays;
}

class Driver {
  const Driver({
    required this.id,
    required this.depotId,
    required this.name,
    this.userId,
    this.phone = '',
    this.employeeCode,
    this.skills = const <String>[],
    this.eligibleVehicleTypes = const <String>[],
    this.maxWorkingHours = 0,
    this.breakRules = const <BreakRule>[],
    this.homeArea,
    this.defaultVehicleId,
    this.status = 'active',
  });

  factory Driver.fromJson(Map<String, dynamic> json) => Driver(
        id: asString(json['id']),
        depotId: asString(json['depot_id']),
        userId: asStringOrNull(json['user_id']),
        name: asString(json['name']),
        phone: asString(json['phone']),
        employeeCode: asStringOrNull(json['employee_code']),
        skills: asStringList(json['skills']),
        eligibleVehicleTypes: asStringList(json['eligible_vehicle_types']),
        maxWorkingHours: asDouble(json['max_working_hours']),
        breakRules: asList(json['break_rules'])
            .map((Object? e) => BreakRule.fromJson(asMap(e)))
            .toList(),
        homeArea: GeoPoint.maybe(json['home_area']),
        defaultVehicleId: asStringOrNull(json['default_vehicle_id']),
        status: asString(json['status'], 'active'),
      );

  final String id;
  final String depotId;
  final String? userId;
  final String name;
  final String phone;
  final String? employeeCode;
  final List<String> skills;
  final List<String> eligibleVehicleTypes;
  final double maxWorkingHours;
  final List<BreakRule> breakRules;
  final GeoPoint? homeArea;
  final String? defaultVehicleId;
  final String status;
}

class Vehicle {
  const Vehicle({
    required this.id,
    required this.plateNumber,
    required this.type,
    this.depotId = '',
    this.capacityKg = 0,
    this.capacityM3 = 0,
    this.capacityParcels = 0,
    this.status = 'active',
  });

  factory Vehicle.fromJson(Map<String, dynamic> json) => Vehicle(
        id: asString(json['id']),
        depotId: asString(json['depot_id']),
        plateNumber: asString(json['plate_number']),
        type: asString(json['type']),
        capacityKg: asDouble(json['capacity_kg']),
        capacityM3: asDouble(json['capacity_m3']),
        capacityParcels: asInt(json['capacity_parcels']),
        status: asString(json['status'], 'active'),
      );

  final String id;
  final String depotId;
  final String plateNumber;
  final String type;
  final double capacityKg;
  final double capacityM3;
  final int capacityParcels;
  final String status;
}

class Shift {
  const Shift({
    required this.id,
    required this.driverId,
    required this.status,
    this.driverName = '',
    this.vehicleId,
    this.vehiclePlate,
    this.depotId = '',
    this.date = '',
    this.startAt,
    this.endAt,
    this.actualStartAt,
    this.actualEndAt,
  });

  factory Shift.fromJson(Map<String, dynamic> json) => Shift(
        id: asString(json['id']),
        driverId: asString(json['driver_id']),
        driverName: asString(json['driver_name']),
        vehicleId: asStringOrNull(json['vehicle_id']),
        vehiclePlate: asStringOrNull(json['vehicle_plate']),
        depotId: asString(json['depot_id']),
        date: asString(json['date']),
        startAt: asDateTimeOrNull(json['start_at']),
        endAt: asDateTimeOrNull(json['end_at']),
        status: asString(json['status'], 'scheduled'),
        actualStartAt: asDateTimeOrNull(json['actual_start_at']),
        actualEndAt: asDateTimeOrNull(json['actual_end_at']),
      );

  final String id;
  final String driverId;
  final String driverName;
  final String? vehicleId;
  final String? vehiclePlate;
  final String depotId;
  final String date;
  final DateTime? startAt;
  final DateTime? endAt;

  /// 'scheduled'|'on_duty'|'on_break'|'off_duty'|'cancelled'|'unavailable'
  final String status;
  final DateTime? actualStartAt;
  final DateTime? actualEndAt;
}

// --------------------------------------------------------------- driver me

class ConsentInfo {
  const ConsentInfo({
    required this.requiredVersion,
    this.acceptedVersion,
    this.textUrl = '',
  });

  factory ConsentInfo.fromJson(Map<String, dynamic> json) => ConsentInfo(
        requiredVersion: asString(json['required_version']),
        acceptedVersion: asStringOrNull(json['accepted_version']),
        textUrl: asString(json['text_url']),
      );

  final String requiredVersion;
  final String? acceptedVersion;
  final String textUrl;
}

class DriverMe {
  const DriverMe({
    required this.driver,
    required this.user,
    required this.consent,
    required this.pingIntervalS,
    this.shift,
    this.vehicle,
    this.serverTime,
  });

  factory DriverMe.fromJson(Map<String, dynamic> json) {
    final Map<String, dynamic>? shift = asMapOrNull(json['shift']);
    final Map<String, dynamic>? vehicle = asMapOrNull(json['vehicle']);
    return DriverMe(
      driver: Driver.fromJson(asMap(json['driver'])),
      user: User.fromJson(asMap(json['user'])),
      shift: shift == null ? null : Shift.fromJson(shift),
      vehicle: vehicle == null ? null : Vehicle.fromJson(vehicle),
      consent: ConsentInfo.fromJson(asMap(json['consent'])),
      pingIntervalS: asInt(json['ping_interval_s'], 20),
      serverTime: asDateTimeOrNull(json['server_time']),
    );
  }

  final Driver driver;
  final User user;
  final Shift? shift;
  final Vehicle? vehicle;
  final ConsentInfo consent;
  final int pingIntervalS;
  final DateTime? serverTime;
}

/// `GET /public/consent/driver?lang=`
class ConsentText {
  const ConsentText({
    required this.version,
    required this.title,
    required this.bodyMarkdown,
  });

  factory ConsentText.fromJson(Map<String, dynamic> json) => ConsentText(
        version: asString(json['version']),
        title: asString(json['title']),
        bodyMarkdown: asString(json['body_markdown']),
      );

  final String version;
  final String title;
  final String bodyMarkdown;
}

// ------------------------------------------------------------------- route

class StopItem {
  const StopItem({required this.name, required this.qty});

  factory StopItem.fromJson(Map<String, dynamic> json) =>
      StopItem(name: asString(json['name']), qty: asDouble(json['qty']));

  final String name;
  final double qty;

  String get qtyLabel =>
      qty == qty.roundToDouble() ? qty.round().toString() : qty.toString();
}

class NavigationLinks {
  const NavigationLinks({required this.googleMapsUrl, required this.wazeUrl});

  factory NavigationLinks.fromJson(Map<String, dynamic> json) =>
      NavigationLinks(
        googleMapsUrl: asString(json['google_maps_url']),
        wazeUrl: asString(json['waze_url']),
      );

  final String googleMapsUrl;
  final String wazeUrl;
}

/// `DriverStop extends RouteStop` (API.md section 7) plus two local-only
/// flags used for the optimistic offline view.
class DriverStop {
  const DriverStop({
    required this.id,
    required this.routeId,
    required this.kind,
    required this.sequence,
    required this.status,
    required this.location,
    required this.address,
    this.orderId,
    this.orderRef,
    this.areaName,
    this.customerName,
    this.serviceType,
    this.windowStart,
    this.windowEnd,
    this.deadline,
    this.plannedArrival,
    this.plannedDeparture,
    this.eta,
    this.etaP10,
    this.etaP90,
    this.slaRisk,
    this.riskReason,
    this.serviceTimeS = 0,
    this.weightKg = 0,
    this.volumeM3 = 0,
    this.parcelCount = 0,
    this.codAmount = 0,
    this.locked = false,
    this.frozen = false,
    this.actualArrival,
    this.actualDeparture,
    this.failureReason,
    this.customerPhoneMasked,
    this.handlingNotes,
    this.items = const <StopItem>[],
    this.requiresPod = const <String>[],
    this.navigation,
    this.canContact = false,
    this.codCollectedLocally = false,
    this.hasPendingSync = false,
  });

  factory DriverStop.fromJson(Map<String, dynamic> json) {
    final Map<String, dynamic>? nav = asMapOrNull(json['navigation']);
    return DriverStop(
      id: asString(json['id']),
      routeId: asString(json['route_id']),
      orderId: asStringOrNull(json['order_id']),
      orderRef: asStringOrNull(json['order_ref']),
      kind: asString(json['kind'], StopKind.delivery),
      sequence: asInt(json['sequence']),
      status: asString(json['status'], StopStatus.pending),
      location: GeoPoint.maybe(json['location']) ?? const GeoPoint(0, 0),
      address: asString(json['address']),
      areaName: asStringOrNull(json['area_name']),
      customerName: asStringOrNull(json['customer_name']),
      serviceType: asStringOrNull(json['service_type']),
      windowStart: asDateTimeOrNull(json['window_start']),
      windowEnd: asDateTimeOrNull(json['window_end']),
      deadline: asDateTimeOrNull(json['deadline']),
      plannedArrival: asDateTimeOrNull(json['planned_arrival']),
      plannedDeparture: asDateTimeOrNull(json['planned_departure']),
      eta: asDateTimeOrNull(json['eta']),
      etaP10: asDateTimeOrNull(json['eta_p10']),
      etaP90: asDateTimeOrNull(json['eta_p90']),
      slaRisk: asDoubleOrNull(json['sla_risk']),
      riskReason: asStringOrNull(json['risk_reason']),
      serviceTimeS: asInt(json['service_time_s']),
      weightKg: asDouble(json['weight_kg']),
      volumeM3: asDouble(json['volume_m3']),
      parcelCount: asInt(json['parcel_count']),
      codAmount: asInt(json['cod_amount']),
      locked: asBool(json['locked']),
      frozen: asBool(json['frozen']),
      actualArrival: asDateTimeOrNull(json['actual_arrival']),
      actualDeparture: asDateTimeOrNull(json['actual_departure']),
      failureReason: asStringOrNull(json['failure_reason']),
      customerPhoneMasked: asStringOrNull(json['customer_phone_masked']),
      handlingNotes: asStringOrNull(json['handling_notes']),
      items: asList(json['items'])
          .map((Object? e) => StopItem.fromJson(asMap(e)))
          .toList(),
      requiresPod: asStringList(json['requires_pod']),
      navigation: nav == null ? null : NavigationLinks.fromJson(nav),
      canContact: asBool(json['can_contact']),
    );
  }

  final String id;
  final String routeId;
  final String? orderId;
  final String? orderRef;
  final String kind;

  /// 1-based position in the route.
  final int sequence;
  final String status;
  final GeoPoint location;
  final String address;
  final String? areaName;
  final String? customerName;
  final String? serviceType;
  final DateTime? windowStart;
  final DateTime? windowEnd;
  final DateTime? deadline;
  final DateTime? plannedArrival;
  final DateTime? plannedDeparture;
  final DateTime? eta;
  final DateTime? etaP10;
  final DateTime? etaP90;
  final double? slaRisk;
  final String? riskReason;
  final int serviceTimeS;
  final double weightKg;
  final double volumeM3;
  final int parcelCount;
  final int codAmount;
  final bool locked;
  final bool frozen;
  final DateTime? actualArrival;
  final DateTime? actualDeparture;
  final String? failureReason;
  final String? customerPhoneMasked;
  final String? handlingNotes;
  final List<StopItem> items;
  final List<String> requiresPod;
  final NavigationLinks? navigation;
  final bool canContact;

  /// Local only: a `cod_collected` event exists in the outbox for this stop.
  final bool codCollectedLocally;

  /// Local only: this stop has outbox events that are not acknowledged yet.
  final bool hasPendingSync;

  bool get isRemaining => StopStatus.remaining.contains(status);
  bool get isFinished => StopStatus.finished.contains(status);

  /// Still to be worked on. A depot-reload/transfer stop the driver already
  /// left stays `arrived` on the server (only `actual_departure` is set by
  /// `departed`), so it no longer counts as open.
  bool get isOpen =>
      isRemaining && (isCustomerWork || actualDeparture == null);
  bool get isCustomerWork => StopKind.customerWork.contains(kind);
  bool get isPickup =>
      kind == StopKind.pickup || kind == StopKind.transferPickup;
  bool get hasCod => codAmount > 0;
  bool get needsCodCollection => hasCod && !codCollectedLocally;

  /// Display name: customer, else order ref, else address.
  String get title {
    final String? name = customerName;
    if (name != null && name.trim().isNotEmpty) return name;
    final String? ref = orderRef;
    if (ref != null && ref.isNotEmpty) return ref;
    return address;
  }

  DriverStop copyWith({
    int? sequence,
    String? status,
    DateTime? actualArrival,
    DateTime? actualDeparture,
    String? failureReason,
    bool? codCollectedLocally,
    bool? hasPendingSync,
  }) {
    return DriverStop(
      id: id,
      routeId: routeId,
      orderId: orderId,
      orderRef: orderRef,
      kind: kind,
      sequence: sequence ?? this.sequence,
      status: status ?? this.status,
      location: location,
      address: address,
      areaName: areaName,
      customerName: customerName,
      serviceType: serviceType,
      windowStart: windowStart,
      windowEnd: windowEnd,
      deadline: deadline,
      plannedArrival: plannedArrival,
      plannedDeparture: plannedDeparture,
      eta: eta,
      etaP10: etaP10,
      etaP90: etaP90,
      slaRisk: slaRisk,
      riskReason: riskReason,
      serviceTimeS: serviceTimeS,
      weightKg: weightKg,
      volumeM3: volumeM3,
      parcelCount: parcelCount,
      codAmount: codAmount,
      locked: locked,
      frozen: frozen,
      actualArrival: actualArrival ?? this.actualArrival,
      actualDeparture: actualDeparture ?? this.actualDeparture,
      failureReason: failureReason ?? this.failureReason,
      customerPhoneMasked: customerPhoneMasked,
      handlingNotes: handlingNotes,
      items: items,
      requiresPod: requiresPod,
      navigation: navigation,
      canContact: canContact,
      codCollectedLocally: codCollectedLocally ?? this.codCollectedLocally,
      hasPendingSync: hasPendingSync ?? this.hasPendingSync,
    );
  }
}

class RouteLoad {
  const RouteLoad({
    this.weightKg = 0,
    this.volumeM3 = 0,
    this.parcels = 0,
    this.utilization = 0,
  });

  factory RouteLoad.fromJson(Map<String, dynamic> json) => RouteLoad(
        weightKg: asDouble(json['weight_kg']),
        volumeM3: asDouble(json['volume_m3']),
        parcels: asInt(json['parcels']),
        utilization: asDouble(json['utilization']),
      );

  final double weightKg;
  final double volumeM3;
  final int parcels;
  final double utilization;
}

class RouteStats {
  const RouteStats({
    this.stops = 0,
    this.completed = 0,
    this.failed = 0,
    this.late = 0,
    this.atRisk = 0,
  });

  factory RouteStats.fromJson(Map<String, dynamic> json) => RouteStats(
        stops: asInt(json['stops']),
        completed: asInt(json['completed']),
        failed: asInt(json['failed']),
        late: asInt(json['late']),
        atRisk: asInt(json['at_risk']),
      );

  final int stops;
  final int completed;
  final int failed;
  final int late;
  final int atRisk;
}

/// `DriverRoute.route`: `Omit<Route, 'stops'> & { stops: DriverStop[] }`.
class RouteInfo {
  const RouteInfo({
    required this.id,
    required this.version,
    required this.status,
    required this.stops,
    this.planId,
    this.depotId = '',
    this.date = '',
    this.waveId,
    this.driverId = '',
    this.driverName = '',
    this.vehicleId = '',
    this.vehiclePlate = '',
    this.vehicleType = '',
    this.locked = false,
    this.startAt,
    this.endAt,
    this.plannedDistanceM = 0,
    this.plannedDurationS = 0,
    this.plannedCost = 0,
    this.load = const RouteLoad(),
    this.stats = const RouteStats(),
    this.color = '#2563eb',
    this.geometry,
  });

  factory RouteInfo.fromJson(Map<String, dynamic> json) {
    final List<DriverStop> stops = asList(json['stops'])
        .map((Object? e) => DriverStop.fromJson(asMap(e)))
        .toList()
      ..sort((DriverStop a, DriverStop b) => a.sequence.compareTo(b.sequence));
    return RouteInfo(
      id: asString(json['id']),
      planId: asStringOrNull(json['plan_id']),
      depotId: asString(json['depot_id']),
      date: asString(json['date']),
      waveId: asStringOrNull(json['wave_id']),
      driverId: asString(json['driver_id']),
      driverName: asString(json['driver_name']),
      vehicleId: asString(json['vehicle_id']),
      vehiclePlate: asString(json['vehicle_plate']),
      vehicleType: asString(json['vehicle_type']),
      version: asInt(json['version']),
      status: asString(json['status']),
      locked: asBool(json['locked']),
      startAt: asDateTimeOrNull(json['start_at']),
      endAt: asDateTimeOrNull(json['end_at']),
      plannedDistanceM: asInt(json['planned_distance_m']),
      plannedDurationS: asInt(json['planned_duration_s']),
      plannedCost: asInt(json['planned_cost']),
      load: RouteLoad.fromJson(asMap(json['load'])),
      stats: RouteStats.fromJson(asMap(json['stats'])),
      color: asString(json['color'], '#2563eb'),
      geometry: asStringOrNull(json['geometry']),
      stops: stops,
    );
  }

  final String id;
  final String? planId;
  final String depotId;
  final String date;
  final String? waveId;
  final String driverId;
  final String driverName;
  final String vehicleId;
  final String vehiclePlate;
  final String vehicleType;
  final int version;
  final String status;
  final bool locked;
  final DateTime? startAt;
  final DateTime? endAt;
  final int plannedDistanceM;
  final int plannedDurationS;
  final int plannedCost;
  final RouteLoad load;
  final RouteStats stats;
  final String color;

  /// Encoded polyline (precision 5) of the planned path, may be null.
  final String? geometry;

  /// Sorted by [DriverStop.sequence].
  final List<DriverStop> stops;

  RouteInfo copyWithStops(List<DriverStop> newStops) {
    return RouteInfo(
      id: id,
      planId: planId,
      depotId: depotId,
      date: date,
      waveId: waveId,
      driverId: driverId,
      driverName: driverName,
      vehicleId: vehicleId,
      vehiclePlate: vehiclePlate,
      vehicleType: vehicleType,
      version: version,
      status: status,
      locked: locked,
      startAt: startAt,
      endAt: endAt,
      plannedDistanceM: plannedDistanceM,
      plannedDurationS: plannedDurationS,
      plannedCost: plannedCost,
      load: load,
      stats: stats,
      color: color,
      geometry: geometry,
      stops: newStops,
    );
  }
}

class DepotInfo {
  const DepotInfo({required this.name, this.location});

  factory DepotInfo.fromJson(Map<String, dynamic> json) => DepotInfo(
        name: asString(json['name']),
        location: GeoPoint.maybe(json['location']),
      );

  final String name;
  final GeoPoint? location;
}

/// One entry of `DriverRoute.changes` (LG-FR-35).
class RouteChange {
  const RouteChange({
    required this.version,
    required this.at,
    this.explanation,
    this.added = const <String>[],
    this.removed = const <String>[],
  });

  factory RouteChange.fromJson(Map<String, dynamic> json) => RouteChange(
        version: asInt(json['version']),
        at: asDateTime(json['at']),
        explanation: asStringOrNull(json['explanation']),
        added: asStringList(json['added']),
        removed: asStringList(json['removed']),
      );

  final int version;
  final DateTime at;
  final String? explanation;
  final List<String> added;
  final List<String> removed;

  Map<String, dynamic> toJson() => <String, dynamic>{
        'version': version,
        'at': iso(at),
        'explanation': explanation,
        'added': added,
        'removed': removed,
      };
}

/// `GET /driver/route` response.
class DriverRoute {
  const DriverRoute({
    required this.route,
    required this.depot,
    this.changes = const <RouteChange>[],
  });

  factory DriverRoute.fromJson(Map<String, dynamic> json) => DriverRoute(
        route: RouteInfo.fromJson(asMap(json['route'])),
        depot: DepotInfo.fromJson(asMap(json['depot'])),
        changes: asList(json['changes'])
            .map((Object? e) => RouteChange.fromJson(asMap(e)))
            .toList(),
      );

  final RouteInfo route;
  final DepotInfo depot;
  final List<RouteChange> changes;

  DriverRoute copyWithStops(List<DriverStop> stops) => DriverRoute(
        route: route.copyWithStops(stops),
        depot: depot,
        changes: changes,
      );

  DriverStop? stopById(String id) {
    for (final DriverStop s in route.stops) {
      if (s.id == id) return s;
    }
    return null;
  }
}

// ------------------------------------------------------------------ events

/// `DriverEventResult` (API.md section 7).
class DriverEventResult {
  const DriverEventResult({
    required this.clientEventId,
    required this.status,
    this.code,
    this.message,
  });

  factory DriverEventResult.fromJson(Map<String, dynamic> json) =>
      DriverEventResult(
        clientEventId: asString(json['client_event_id']),
        status: asString(json['status']),
        code: asStringOrNull(json['code']),
        message: asStringOrNull(json['message']),
      );

  final String clientEventId;

  /// 'accepted' | 'duplicate' | 'rejected' | 'conflict'
  final String status;
  final String? code;
  final String? message;
}

/// `POST /driver/events` response.
class EventsResponse {
  const EventsResponse({required this.results, this.routeVersion});

  factory EventsResponse.fromJson(Map<String, dynamic> json) => EventsResponse(
        results: asList(json['results'])
            .map((Object? e) => DriverEventResult.fromJson(asMap(e)))
            .toList(),
        routeVersion: asIntOrNull(json['route_version']),
      );

  final List<DriverEventResult> results;
  final int? routeVersion;
}

/// `PingIn` (API.md section 7).
class PingIn {
  const PingIn({
    required this.ts,
    required this.lat,
    required this.lng,
    this.speedMps,
    this.heading,
    this.accuracyM,
    this.batteryPct,
  });

  factory PingIn.fromJson(Map<String, dynamic> json) => PingIn(
        ts: asDateTime(json['ts']),
        lat: asDouble(json['lat']),
        lng: asDouble(json['lng']),
        speedMps: asDoubleOrNull(json['speed_mps']),
        heading: asDoubleOrNull(json['heading']),
        accuracyM: asDoubleOrNull(json['accuracy_m']),
        batteryPct: asIntOrNull(json['battery_pct']),
      );

  final DateTime ts;
  final double lat;
  final double lng;
  final double? speedMps;
  final double? heading;
  final double? accuracyM;
  final int? batteryPct;

  Map<String, dynamic> toJson() => <String, dynamic>{
        'ts': iso(ts),
        'lat': lat,
        'lng': lng,
        if (speedMps != null) 'speed_mps': speedMps,
        if (heading != null) 'heading': heading,
        if (accuracyM != null) 'accuracy_m': accuracyM,
        if (batteryPct != null) 'battery_pct': batteryPct,
      };
}

/// `POST /driver/pings` response.
class PingsResponse {
  const PingsResponse({
    required this.accepted,
    required this.rejected,
    this.reason,
  });

  factory PingsResponse.fromJson(Map<String, dynamic> json) => PingsResponse(
        accepted: asInt(json['accepted']),
        rejected: asInt(json['rejected']),
        reason: asStringOrNull(json['reason']),
      );

  final int accepted;
  final int rejected;
  final String? reason;
}

/// Quality block of the `POST /driver/pod` response.
class PodQuality {
  const PodQuality({
    required this.ok,
    this.issues = const <String>[],
    this.blurScore,
    this.brightness,
  });

  factory PodQuality.fromJson(Map<String, dynamic> json) => PodQuality(
        ok: asBool(json['ok'], true),
        issues: asStringList(json['issues']),
        blurScore: asDoubleOrNull(json['blur_score']),
        brightness: asDoubleOrNull(json['brightness']),
      );

  final bool ok;

  /// 'blurry'|'too_dark'|'too_bright'|'low_resolution'|'duplicate_photo'|
  /// 'blank_signature'|'location_mismatch'
  final List<String> issues;
  final double? blurScore;
  final double? brightness;

  bool get hasIssues => !ok || issues.isNotEmpty;

  Map<String, dynamic> toJson() => <String, dynamic>{
        'ok': ok,
        'issues': issues,
        'blur_score': blurScore,
        'brightness': brightness,
      };
}

/// `POST /driver/pod` response.
class PodUploadResult {
  const PodUploadResult({
    required this.podId,
    required this.clientPodId,
    required this.duplicate,
    required this.quality,
  });

  factory PodUploadResult.fromJson(Map<String, dynamic> json) =>
      PodUploadResult(
        podId: asString(json['pod_id']),
        clientPodId: asString(json['client_pod_id']),
        duplicate: asBool(json['duplicate']),
        quality: PodQuality.fromJson(asMap(json['quality'])),
      );

  final String podId;
  final String clientPodId;
  final bool duplicate;
  final PodQuality quality;
}

/// `POST /driver/stops/{id}/contact` response.
class ContactResult {
  const ContactResult({required this.uri, this.expiresAt});

  factory ContactResult.fromJson(Map<String, dynamic> json) => ContactResult(
        uri: asString(json['uri']),
        expiresAt: asDateTimeOrNull(json['expires_at']),
      );

  final String uri;
  final DateTime? expiresAt;
}

/// Item of `GET /driver/notifications`.
class DriverNotification {
  const DriverNotification({
    required this.id,
    required this.kind,
    required this.title,
    required this.body,
    required this.createdAt,
    this.routeVersion,
    this.isRead = false,
  });

  factory DriverNotification.fromJson(Map<String, dynamic> json) =>
      DriverNotification(
        id: asString(json['id']),
        kind: asString(json['kind'], 'message'),
        title: asString(json['title']),
        body: asString(json['body']),
        createdAt: asDateTime(json['created_at']),
        routeVersion: asIntOrNull(json['route_version']),
      );

  final String id;

  /// 'route_changed' | 'stop_added' | 'stop_removed' | 'message'
  final String kind;
  final String title;
  final String body;
  final DateTime createdAt;
  final int? routeVersion;
  final bool isRead;
}
