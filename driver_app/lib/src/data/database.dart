import 'dart:convert';

import 'package:path/path.dart' as p;
import 'package:sqflite/sqflite.dart';

import '../util/json.dart';

/// The app's SQLite database: outbox (events, POD files, pings), sync
/// problems, notifications and a small key-value store (route cache,
/// duty state, consent, ...). Survives app restarts.
class AppDatabase {
  AppDatabase._(this.db);

  final Database db;

  static const int _schemaVersion = 1;

  static Future<AppDatabase> open({String fileName = 'driver_app.db'}) async {
    final String dir = await getDatabasesPath();
    final Database db = await openDatabase(
      p.join(dir, fileName),
      version: _schemaVersion,
      onCreate: (Database db, int version) => _createSchemaV1(db),
      onUpgrade: (Database db, int oldVersion, int newVersion) async {
        // Future migrations go here (e.g. if (oldVersion < 2) {...}).
      },
    );
    return AppDatabase._(db);
  }

  static Future<void> _createSchemaV1(Database db) async {
    final Batch b = db.batch();
    b.execute('''
      CREATE TABLE outbox_events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        client_event_id TEXT NOT NULL UNIQUE,
        user_id TEXT NOT NULL,
        type TEXT NOT NULL,
        stop_id TEXT,
        occurred_ms INTEGER NOT NULL,
        body TEXT NOT NULL,
        depends_on TEXT NOT NULL DEFAULT '[]',
        state TEXT NOT NULL DEFAULT 'pending',
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        created_ms INTEGER NOT NULL,
        acked_ms INTEGER
      )''');
    b.execute(
        'CREATE INDEX idx_events_user_state ON outbox_events(user_id, state, seq)');
    b.execute('''
      CREATE TABLE outbox_pods (
        client_pod_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        stop_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        file_path TEXT NOT NULL,
        taken_ms INTEGER NOT NULL,
        lat REAL,
        lng REAL,
        status TEXT NOT NULL DEFAULT 'pending',
        server_pod_id TEXT,
        quality TEXT,
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT,
        created_ms INTEGER NOT NULL
      )''');
    b.execute(
        'CREATE INDEX idx_pods_user_status ON outbox_pods(user_id, status, created_ms)');
    b.execute('''
      CREATE TABLE ping_queue (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        ts_ms INTEGER NOT NULL,
        body TEXT NOT NULL
      )''');
    b.execute('CREATE INDEX idx_pings_user ON ping_queue(user_id, id)');
    b.execute('''
      CREATE TABLE sync_problems (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        ref_id TEXT,
        event_type TEXT,
        stop_id TEXT,
        code TEXT,
        message TEXT,
        created_ms INTEGER NOT NULL
      )''');
    b.execute('''
      CREATE TABLE notifications (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        created_ms INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        route_version INTEGER,
        is_read INTEGER NOT NULL DEFAULT 0
      )''');
    b.execute(
        'CREATE INDEX idx_notifications_user ON notifications(user_id, created_ms)');
    b.execute('CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT)');
    await b.commit(noResult: true);
  }
}

/// Tiny persistent key-value store on top of the `kv` table.
class KvStore {
  KvStore(this._db);

  final Database _db;

  Future<String?> get(String key) async {
    final List<Map<String, Object?>> rows = await _db.query(
      'kv',
      columns: <String>['value'],
      where: 'key = ?',
      whereArgs: <Object?>[key],
      limit: 1,
    );
    if (rows.isEmpty) return null;
    return asStringOrNull(rows.first['value']);
  }

  Future<void> set(String key, String? value) async {
    if (value == null) {
      await _db.delete('kv', where: 'key = ?', whereArgs: <Object?>[key]);
      return;
    }
    await _db.insert(
      'kv',
      <String, Object?>{'key': key, 'value': value},
      conflictAlgorithm: ConflictAlgorithm.replace,
    );
  }

  Future<void> remove(String key) => set(key, null);

  Future<int?> getInt(String key) async => asIntOrNull(await get(key));

  Future<void> setInt(String key, int? value) => set(key, value?.toString());

  Future<Map<String, dynamic>?> getJson(String key) async {
    final String? raw = await get(key);
    if (raw == null || raw.isEmpty) return null;
    try {
      return asMapOrNull(jsonDecode(raw));
    } on FormatException {
      return null;
    }
  }

  Future<void> setJson(String key, Object? value) =>
      set(key, value == null ? null : jsonEncode(value));
}
