import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';
import 'package:provider/provider.dart';

import '../../api/models.dart';
import '../../config.dart';
import '../../data/outbox_models.dart';
import '../../data/sync_service.dart';
import '../../l10n/localizations.dart';
import '../../state/route_controller.dart';
import '../../state/stop_actions.dart';
import '../widgets/common.dart';
import 'pod_screen.dart' show podQualityBadge, podStamp;

/// Failed delivery (LG-FR-51): reason (FailureReason), note (required for
/// `other`) and an optional photo.
class FailScreen extends StatefulWidget {
  const FailScreen({super.key, required this.stopId});

  final String stopId;

  @override
  State<FailScreen> createState() => _FailScreenState();
}

class _FailScreenState extends State<FailScreen> {
  late final StopActions _actions;
  late final SyncService _sync;
  late final RouteController _route;
  StreamSubscription<PodUploadEvent>? _podSub;

  final TextEditingController _note = TextEditingController();
  String? _reason;
  OutboxPod? _photo;
  PodUploadEvent? _photoResult;
  bool _capturing = false;
  bool _submitting = false;
  bool _done = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _actions = context.read<StopActions>();
    _sync = context.read<SyncService>();
    _route = context.read<RouteController>();
    _podSub = _sync.podEvents.listen((PodUploadEvent e) {
      if (!mounted || e.clientPodId != _photo?.clientPodId) return;
      setState(() => _photoResult = e);
    });
  }

  @override
  void dispose() {
    unawaited(_podSub?.cancel());
    _note.dispose();
    final OutboxPod? photo = _photo;
    if (!_done && photo != null) unawaited(_actions.discardPod(photo.clientPodId));
    super.dispose();
  }

  Future<void> _takePhoto() async {
    final DriverStop? stop = _route.stopById(widget.stopId);
    if (stop == null || _capturing) return;
    XFile? file;
    try {
      file = await ImagePicker().pickImage(
        source: ImageSource.camera,
        maxWidth: AppConfig.podMaxDimension,
        maxHeight: AppConfig.podMaxDimension,
        imageQuality: AppConfig.podImageQuality,
        requestFullMetadata: false,
      );
    } on PlatformException catch (e) {
      if (!mounted) return;
      showSnack(
        context,
        e.code == 'camera_access_denied'
            ? context.tr(Str.cameraDenied)
            : context.tr(Str.cameraError),
      );
      return;
    }
    if (file == null || !mounted) return;
    setState(() => _capturing = true);
    try {
      final OutboxPod? old = _photo;
      final OutboxPod pod = await _actions.addPhoto(stop, file.path);
      if (old != null) await _actions.discardPod(old.clientPodId);
      if (!mounted) return;
      setState(() {
        _photo = pod;
        _photoResult = null;
      });
    } finally {
      if (mounted) setState(() => _capturing = false);
    }
  }

  Future<void> _removePhoto() async {
    final OutboxPod? old = _photo;
    setState(() {
      _photo = null;
      _photoResult = null;
    });
    if (old != null) await _actions.discardPod(old.clientPodId);
  }

  Future<void> _submit() async {
    final DriverStop? stop = _route.stopById(widget.stopId);
    final String? reason = _reason;
    if (stop == null || _submitting) return;
    if (reason == null) {
      setState(() => _error = context.tr(Str.reasonRequired));
      return;
    }
    final String note = _note.text.trim();
    if (reason == FailureReasons.other && note.isEmpty) {
      setState(() => _error = context.tr(Str.noteRequiredForOther));
      return;
    }
    setState(() {
      _submitting = true;
      _error = null;
    });
    try {
      final OutboxPod? photo = _photo;
      await _actions.fail(
        stop: stop,
        reason: reason,
        note: note,
        podIds: photo == null ? const <String>[] : <String>[photo.clientPodId],
      );
      _done = true;
      if (!mounted) return;
      showSnack(
        context,
        _sync.isOnline
            ? context.tr(Str.savedAndSyncing)
            : context.tr(Str.offlineQueued),
      );
      Navigator.of(context).pop(true);
    } finally {
      if (mounted && !_done) setState(() => _submitting = false);
    }
  }

  Future<void> _confirmDiscardAndPop() async {
    final bool discard = await confirmDialog(
      context,
      title: context.tr(Str.discardTitle),
      body: context.tr(Str.discardBody),
      confirmLabel: context.tr(Str.discard),
    );
    if (!discard || !mounted) return;
    Navigator.of(context).pop(false);
  }

  @override
  Widget build(BuildContext context) {
    final DriverStop? stop =
        context.watch<RouteController>().stopById(widget.stopId);
    if (stop == null) {
      return Scaffold(
        appBar: AppBar(title: Text(context.tr(Str.failTitle))),
        body: EmptyState(
          icon: Icons.wrong_location_outlined,
          title: context.tr(Str.stopNotInRoute),
        ),
      );
    }
    final ThemeData theme = Theme.of(context);
    final OutboxPod? photo = _photo;

    return PopScope<Object?>(
      canPop: _done || photo == null,
      onPopInvokedWithResult: (bool didPop, Object? result) {
        if (!didPop) unawaited(_confirmDiscardAndPop());
      },
      child: Scaffold(
        appBar: AppBar(title: Text(context.tr(Str.failTitle))),
        body: ListView(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
          children: <Widget>[
            Text('#${stop.sequence} ${stop.title}',
                style: theme.textTheme.titleMedium),
            Text(stop.address, style: theme.textTheme.bodySmall),
            SectionHeader(context.tr(Str.chooseReason)),
            ChoiceChips<String>(
              values: FailureReasons.all,
              selected: _reason,
              labelOf: context.l10n.failureReason,
              onSelected: (String v) => setState(() {
                _reason = v;
                _error = null;
              }),
            ),
            SectionHeader(context.tr(Str.note)),
            TextField(
              controller: _note,
              minLines: 2,
              maxLines: 4,
              textCapitalization: TextCapitalization.sentences,
              decoration: InputDecoration(
                hintText: _reason == FailureReasons.other
                    ? context.tr(Str.requiredField)
                    : context.tr(Str.optionalField),
                border: const OutlineInputBorder(),
              ),
              onChanged: (_) {
                if (_error != null) setState(() => _error = null);
              },
            ),
            SectionHeader(context.tr(Str.optionalPhoto)),
            if (photo == null)
              Align(
                alignment: Alignment.centerLeft,
                child: OutlinedButton.icon(
                  onPressed: _capturing ? null : _takePhoto,
                  icon: const Icon(Icons.add_a_photo_outlined),
                  label: Text(context.tr(Str.takePhoto)),
                ),
              )
            else
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  ClipRRect(
                    borderRadius: BorderRadius.circular(8),
                    child: Image.file(
                      File(photo.filePath),
                      width: 104,
                      height: 104,
                      fit: BoxFit.cover,
                      cacheWidth: 300,
                      errorBuilder: (_, __, ___) =>
                          const Icon(Icons.broken_image_outlined),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: <Widget>[
                        Text(podStamp(context, photo),
                            style: theme.textTheme.labelSmall),
                        podQualityBadge(context, _photoResult),
                        Row(
                          children: <Widget>[
                            TextButton(
                              onPressed: _capturing ? null : _takePhoto,
                              child: Text(context.tr(Str.retake)),
                            ),
                            TextButton(
                              onPressed: _removePhoto,
                              child: Text(context.tr(Str.removePhoto)),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            if (_error != null) ...<Widget>[
              const SizedBox(height: 12),
              Text(_error!, style: TextStyle(color: theme.colorScheme.error)),
            ],
          ],
        ),
        bottomNavigationBar: SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 12),
            child: FilledButton.icon(
              onPressed: _submitting || _capturing ? null : _submit,
              style: FilledButton.styleFrom(
                backgroundColor: theme.colorScheme.error,
                foregroundColor: theme.colorScheme.onError,
                minimumSize: const Size.fromHeight(48),
              ),
              icon: const Icon(Icons.cancel_outlined),
              label: Text(context.tr(Str.submitFailure)),
            ),
          ),
        ),
      ),
    );
  }
}
