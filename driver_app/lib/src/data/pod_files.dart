import 'dart:io';
import 'dart:typed_data';

import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';

/// Proof-of-delivery files live in `<app documents>/pod/<client_pod_id>.*`
/// (not in the cache dir, which Android may clear) until the server has
/// acknowledged the upload.
class PodFileStore {
  PodFileStore(this._dir);

  final Directory _dir;

  static Future<PodFileStore> open() async {
    final Directory docs = await getApplicationDocumentsDirectory();
    final Directory dir = Directory(p.join(docs.path, 'pod'));
    if (!await dir.exists()) {
      await dir.create(recursive: true);
    }
    return PodFileStore(dir);
  }

  /// Moves a camera capture into the POD directory.
  Future<String> importPhoto(String sourcePath, String clientPodId) async {
    final String dest = p.join(_dir.path, '$clientPodId.jpg');
    await File(sourcePath).copy(dest);
    try {
      await File(sourcePath).delete();
    } on FileSystemException {
      // The picker's temp file is in the cache dir; leaving it is harmless.
    }
    return dest;
  }

  Future<String> writeSignature(Uint8List png, String clientPodId) async {
    final String dest = p.join(_dir.path, '$clientPodId.png');
    await File(dest).writeAsBytes(png, flush: true);
    return dest;
  }

  Future<void> delete(String path) async {
    try {
      final File f = File(path);
      if (await f.exists()) await f.delete();
    } on FileSystemException {
      // Ignore: nothing else to do.
    }
  }

  Future<bool> exists(String path) => File(path).exists();

  Future<int> sizeOf(String path) async {
    try {
      return await File(path).length();
    } on FileSystemException {
      return 0;
    }
  }
}
