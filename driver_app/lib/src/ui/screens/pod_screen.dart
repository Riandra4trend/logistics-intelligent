import 'dart:async';
import 'dart:io';
import 'dart:typed_data';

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
import '../../util/time_format.dart';
import '../widgets/cod_dialog.dart' show parseIdr;
import '../widgets/common.dart';
import 'signature_pad_screen.dart';

/// Proof of delivery (LG-FR-52): photo(s), signature and/or recipient name +
/// relation (at least one), COD confirmation when `cod_amount > 0`, time +
/// location stamp. Every photo/signature gets a `client_pod_id`, is stored in
/// the outbox and uploaded right away when online; quality issues reported by
/// the server while the driver is still here offer a retake.
class PodScreen extends StatefulWidget {
  const PodScreen({super.key, required this.stopId});

  final String stopId;

  @override
  State<PodScreen> createState() => _PodScreenState();
}

class _PodScreenState extends State<PodScreen> {
  late final StopActions _actions;
  late final SyncService _sync;
  late final RouteController _route;
  StreamSubscription<PodUploadEvent>? _podSub;

  final List<OutboxPod> _photos = <OutboxPod>[];
  OutboxPod? _signaturePod;
  Uint8List? _signaturePng;
  final Map<String, PodUploadEvent> _results = <String, PodUploadEvent>{};

  final TextEditingController _recipient = TextEditingController();
  final TextEditingController _codAmount = TextEditingController();
  String? _relation;
  bool _codConfirmed = false;
  String _codMethod = CodMethods.all.first;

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
    _podSub = _sync.podEvents.listen(_onPodEvent);
    final DriverStop? stop = _route.stopById(widget.stopId);
    if (stop != null) _codAmount.text = '${stop.codAmount}';
  }

  @override
  void dispose() {
    unawaited(_podSub?.cancel());
    _recipient.dispose();
    _codAmount.dispose();
    if (!_done) {
      // Left without saving: captured proofs are not referenced by any
      // event, so they are removed (files included).
      for (final OutboxPod p in _photos) {
        unawaited(_actions.discardPod(p.clientPodId));
      }
      final OutboxPod? sig = _signaturePod;
      if (sig != null) unawaited(_actions.discardPod(sig.clientPodId));
    }
    super.dispose();
  }

  bool get _hasUnsaved =>
      _photos.isNotEmpty ||
      _signaturePod != null ||
      _recipient.text.trim().isNotEmpty;

  // ------------------------------------------------------------ POD events

  void _onPodEvent(PodUploadEvent event) {
    if (!mounted) return;
    setState(() => _results[event.clientPodId] = event);
    final PodQuality? q = event.quality;
    if (q == null || !q.hasIssues || _submitting) return;
    OutboxPod? photo;
    for (final OutboxPod p in _photos) {
      if (p.clientPodId == event.clientPodId) photo = p;
    }
    final bool isSignature = _signaturePod?.clientPodId == event.clientPodId;
    if (photo == null && !isSignature) return;
    final OutboxPod? target = photo;
    showSnack(
      context,
      context.tr(Str.qualityIssuesBody,
          <String, Object?>{'issues': _issueLabels(q).join(', ')}),
      action: SnackBarAction(
        label: context.tr(Str.retake),
        onPressed: () {
          if (target != null) {
            unawaited(_takePhoto(replacing: target));
          } else {
            unawaited(_sign());
          }
        },
      ),
    );
  }

  List<String> _issueLabels(PodQuality q) {
    if (q.issues.isEmpty) return <String>[context.tr(Str.qualityIssuesTitle)];
    return q.issues.map(context.l10n.qualityIssue).toList();
  }

  // --------------------------------------------------------------- capture

  Future<void> _takePhoto({OutboxPod? replacing}) async {
    final DriverStop? stop = _route.stopById(widget.stopId);
    if (stop == null || _capturing) return;
    if (replacing == null && _photos.length >= AppConfig.maxPodPhotos) return;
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
      final OutboxPod pod = await _actions.addPhoto(stop, file.path);
      if (replacing != null) await _actions.discardPod(replacing.clientPodId);
      if (!mounted) return;
      setState(() {
        final int index = replacing == null
            ? -1
            : _photos.indexWhere(
                (OutboxPod p) => p.clientPodId == replacing.clientPodId);
        if (index >= 0) {
          _photos[index] = pod;
        } else {
          _photos.add(pod);
        }
        if (replacing != null) _results.remove(replacing.clientPodId);
        _error = null;
      });
    } on Object {
      if (mounted) showSnack(context, context.tr(Str.cameraError));
    } finally {
      if (mounted) setState(() => _capturing = false);
    }
  }

  Future<void> _removePhoto(OutboxPod pod) async {
    setState(() {
      _photos.removeWhere((OutboxPod p) => p.clientPodId == pod.clientPodId);
      _results.remove(pod.clientPodId);
    });
    await _actions.discardPod(pod.clientPodId);
  }

  Future<void> _sign() async {
    final DriverStop? stop = _route.stopById(widget.stopId);
    if (stop == null) return;
    final Uint8List? png = await Navigator.of(context).push<Uint8List>(
      MaterialPageRoute<Uint8List>(builder: (_) => const SignaturePadScreen()),
    );
    if (png == null || !mounted) return;
    setState(() => _capturing = true);
    try {
      final OutboxPod? old = _signaturePod;
      final OutboxPod pod = await _actions.addSignature(stop, png);
      if (old != null) await _actions.discardPod(old.clientPodId);
      if (!mounted) return;
      setState(() {
        if (old != null) _results.remove(old.clientPodId);
        _signaturePod = pod;
        _signaturePng = png;
        _error = null;
      });
    } finally {
      if (mounted) setState(() => _capturing = false);
    }
  }

  Future<void> _clearSignature() async {
    final OutboxPod? old = _signaturePod;
    setState(() {
      _signaturePod = null;
      _signaturePng = null;
      if (old != null) _results.remove(old.clientPodId);
    });
    if (old != null) await _actions.discardPod(old.clientPodId);
  }

  // ---------------------------------------------------------------- submit

  Set<String> _allowedProofs(DriverStop stop) => stop.requiresPod.isEmpty
      ? <String>{PodKind.photo, PodKind.signature, PodKind.recipientName}
      : stop.requiresPod.toSet();

  bool _proofSatisfied(DriverStop stop) {
    final Set<String> allowed = _allowedProofs(stop);
    return (allowed.contains(PodKind.photo) && _photos.isNotEmpty) ||
        (allowed.contains(PodKind.signature) && _signaturePod != null) ||
        (allowed.contains(PodKind.recipientName) &&
            _recipient.text.trim().isNotEmpty);
  }

  /// Waits (bounded) for the server's quality verdict of [ids].
  Future<bool> _qualityHasIssues(List<String> ids) async {
    final DateTime deadline = DateTime.now().add(AppConfig.podQualityWait);
    for (final String id in ids) {
      if (!_results.containsKey(id)) unawaited(_sync.uploadPodNow(id));
    }
    while (mounted &&
        DateTime.now().isBefore(deadline) &&
        ids.any((String id) => !_results.containsKey(id))) {
      await Future<void>.delayed(const Duration(milliseconds: 300));
    }
    return ids.any((String id) => _results[id]?.quality?.hasIssues ?? false);
  }

  Future<void> _submit() async {
    final DriverStop? stop = _route.stopById(widget.stopId);
    if (stop == null || _submitting) return;
    final String name = _recipient.text.trim();
    if (!_proofSatisfied(stop)) {
      setState(() => _error = context.tr(Str.podRequirementMissing));
      return;
    }
    CodPayment? cod;
    if (stop.needsCodCollection) {
      if (!_codConfirmed) {
        setState(() => _error = context.tr(Str.codConfirmRequired));
        return;
      }
      final int? amount = parseIdr(_codAmount.text);
      if (amount == null || amount <= 0) {
        setState(() => _error = context.tr(Str.invalidAmount));
        return;
      }
      cod = CodPayment(amount: amount, method: _codMethod);
    }

    setState(() {
      _submitting = true;
      _error = null;
    });
    try {
      final List<String> podIds = <String>[
        ..._photos.map((OutboxPod p) => p.clientPodId),
        if (_signaturePod != null) _signaturePod!.clientPodId,
      ];

      // Give the quality check a chance while the driver is still here.
      if (_sync.isOnline && podIds.isNotEmpty) {
        final bool issues = await _qualityHasIssues(podIds);
        if (!mounted) return;
        if (issues) {
          final bool retake = await _askRetake(podIds);
          if (!mounted) return;
          if (retake) {
            final OutboxPod? sig = _signaturePod;
            if (sig != null && (_results[sig.clientPodId]?.quality?.hasIssues ?? false)) {
              await _clearSignature();
            }
            return;
          }
        }
      }

      await _actions.deliver(
        stop: stop,
        podIds: podIds,
        recipientName: name.isEmpty ? null : name,
        recipientRelation: name.isEmpty ? null : _relation,
        cod: cod,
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

  Future<bool> _askRetake(List<String> podIds) async {
    final Set<String> labels = <String>{};
    for (final String id in podIds) {
      final PodQuality? q = _results[id]?.quality;
      if (q != null && q.hasIssues) labels.addAll(_issueLabels(q));
    }
    final bool? retake = await showDialog<bool>(
      context: context,
      builder: (BuildContext ctx) => AlertDialog(
        icon: const Icon(Icons.photo_camera_back_outlined),
        title: Text(ctx.tr(Str.qualityIssuesTitle)),
        content: Text(ctx.tr(Str.qualityIssuesBody,
            <String, Object?>{'issues': labels.join(', ')})),
        actions: <Widget>[
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: Text(ctx.tr(Str.submitAnyway)),
          ),
          FilledButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child: Text(ctx.tr(Str.retake)),
          ),
        ],
      ),
    );
    return retake ?? true;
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

  // ----------------------------------------------------------------- build

  @override
  Widget build(BuildContext context) {
    final DriverStop? stop = context.watch<RouteController>().stopById(widget.stopId);
    if (stop == null) {
      return Scaffold(
        appBar: AppBar(title: Text(context.tr(Str.podTitle))),
        body: EmptyState(
          icon: Icons.wrong_location_outlined,
          title: context.tr(Str.stopNotInRoute),
        ),
      );
    }
    final ThemeData theme = Theme.of(context);
    final Set<String> allowed = _allowedProofs(stop);
    final bool needsCod = stop.needsCodCollection;
    final int? typedAmount = parseIdr(_codAmount.text);

    return PopScope<Object?>(
      canPop: _done || !_hasUnsaved,
      onPopInvokedWithResult: (bool didPop, Object? result) {
        if (!didPop) unawaited(_confirmDiscardAndPop());
      },
      child: Scaffold(
        appBar: AppBar(title: Text(context.tr(Str.podTitle))),
        body: ListView(
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
          children: <Widget>[
            Text('#${stop.sequence} ${stop.title}',
                style: theme.textTheme.titleMedium),
            Text(stop.address, style: theme.textTheme.bodySmall),
            const SizedBox(height: 12),
            Card(
              color: theme.colorScheme.secondaryContainer,
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Row(
                  children: <Widget>[
                    const Icon(Icons.info_outline),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(stop.requiresPod.isEmpty
                          ? context.tr(Str.podRequirementHint)
                          : allowed.map((String k) => _proofLabel(context, k)).join(' / ')),
                    ),
                  ],
                ),
              ),
            ),

            // ------------------------------------------------------ photos
            SectionHeader(
              context.tr(Str.photos),
              trailing: Text('${_photos.length}/${AppConfig.maxPodPhotos}'),
            ),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: <Widget>[
                for (final OutboxPod p in _photos)
                  _PodThumb(
                    pod: p,
                    result: _results[p.clientPodId],
                    onRetake: () => _takePhoto(replacing: p),
                    onRemove: () => _removePhoto(p),
                  ),
                if (_photos.length < AppConfig.maxPodPhotos)
                  SizedBox(
                    width: 104,
                    height: 104,
                    child: OutlinedButton(
                      onPressed: _capturing ? null : () => _takePhoto(),
                      style: OutlinedButton.styleFrom(
                        padding: EdgeInsets.zero,
                        shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(8)),
                      ),
                      child: _capturing
                          ? const SizedBox(
                              width: 24,
                              height: 24,
                              child: CircularProgressIndicator(strokeWidth: 2),
                            )
                          : Column(
                              mainAxisSize: MainAxisSize.min,
                              children: <Widget>[
                                const Icon(Icons.add_a_photo_outlined),
                                const SizedBox(height: 4),
                                Text(context.tr(Str.takePhoto),
                                    textAlign: TextAlign.center,
                                    style: theme.textTheme.labelSmall),
                              ],
                            ),
                    ),
                  ),
              ],
            ),

            // --------------------------------------------------- signature
            SectionHeader(context.tr(Str.signature)),
            if (_signaturePng != null && _signaturePod != null)
              _SignaturePreview(
                png: _signaturePng!,
                pod: _signaturePod!,
                result: _results[_signaturePod!.clientPodId],
                onResign: _sign,
                onClear: _clearSignature,
              )
            else
              OutlinedButton.icon(
                onPressed: _capturing ? null : _sign,
                icon: const Icon(Icons.draw_outlined),
                label: Text(context.tr(Str.signHere)),
              ),

            // ---------------------------------------------------- recipient
            SectionHeader(context.tr(Str.recipientName)),
            TextField(
              controller: _recipient,
              textCapitalization: TextCapitalization.words,
              decoration: InputDecoration(
                labelText: context.tr(Str.recipientName),
                border: const OutlineInputBorder(),
              ),
              onChanged: (_) => setState(() => _error = null),
            ),
            const SizedBox(height: 8),
            Text(context.tr(Str.recipientRelation),
                style: theme.textTheme.labelLarge),
            const SizedBox(height: 4),
            ChoiceChips<String>(
              values: RecipientRelations.all,
              selected: _relation,
              labelOf: context.l10n.relation,
              onSelected: (String v) => setState(() => _relation = v),
            ),

            // ---------------------------------------------------------- COD
            if (stop.hasCod) ...<Widget>[
              SectionHeader(context.tr(Str.codSectionTitle)),
              if (!needsCod)
                ListTile(
                  leading: const Icon(Icons.check_circle, color: Color(0xFF16A34A)),
                  title: Text(context.tr(Str.evCodCollected)),
                  subtitle: Text(formatIdr(stop.codAmount)),
                )
              else ...<Widget>[
                CheckboxListTile(
                  value: _codConfirmed,
                  contentPadding: EdgeInsets.zero,
                  controlAffinity: ListTileControlAffinity.leading,
                  title: Text(context.tr(Str.codConfirmCheckbox,
                      <String, Object?>{'amount': formatIdr(stop.codAmount)})),
                  onChanged: (bool? v) => setState(() {
                    _codConfirmed = v ?? false;
                    _error = null;
                  }),
                ),
                TextField(
                  controller: _codAmount,
                  keyboardType: TextInputType.number,
                  inputFormatters: <TextInputFormatter>[
                    FilteringTextInputFormatter.digitsOnly,
                  ],
                  decoration: InputDecoration(
                    labelText: context.tr(Str.codAmount),
                    prefixText: 'Rp ',
                    border: const OutlineInputBorder(),
                  ),
                  onChanged: (_) => setState(() {}),
                ),
                if (typedAmount != null && typedAmount != stop.codAmount)
                  Padding(
                    padding: const EdgeInsets.only(top: 4),
                    child: Text(
                      context.tr(Str.codAmountMismatch, <String, Object?>{
                        'amount': formatIdr(stop.codAmount),
                      }),
                      style: TextStyle(color: theme.colorScheme.error),
                    ),
                  ),
                const SizedBox(height: 8),
                Text(context.tr(Str.codMethod), style: theme.textTheme.labelLarge),
                const SizedBox(height: 4),
                ChoiceChips<String>(
                  values: CodMethods.all,
                  selected: _codMethod,
                  labelOf: context.l10n.codMethod,
                  onSelected: (String v) => setState(() => _codMethod = v),
                ),
              ],
            ],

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
                  minimumSize: const Size.fromHeight(48)),
              icon: _submitting
                  ? const SizedBox(
                      width: 18,
                      height: 18,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Icon(Icons.task_alt),
              label: Text(_submitting
                  ? context.tr(Str.checkingQuality)
                  : context.tr(Str.submitDelivery)),
            ),
          ),
        ),
      ),
    );
  }

  static String _proofLabel(BuildContext context, String kind) {
    switch (kind) {
      case PodKind.photo:
        return context.tr(Str.photos);
      case PodKind.signature:
        return context.tr(Str.signature);
      default:
        return context.tr(Str.recipientName);
    }
  }
}

/// Time + location stamp of a proof.
String podStamp(BuildContext context, OutboxPod pod) {
  final double? lat = pod.lat;
  final double? lng = pod.lng;
  return context.tr(Str.stampLabel, <String, Object?>{
    'time': formatTime(pod.takenAt),
    'loc': lat == null || lng == null
        ? context.tr(Str.noLocationFix)
        : '${lat.toStringAsFixed(5)}, ${lng.toStringAsFixed(5)}',
  });
}

/// Quality state of an uploaded proof: null (pending), ok, or issues.
Widget podQualityBadge(BuildContext context, PodUploadEvent? result) {
  final PodQuality? q = result?.quality;
  if (result == null) {
    return Text(context.tr(Str.uploadPending),
        style: Theme.of(context).textTheme.labelSmall);
  }
  if (q == null) {
    return Text(
      result.permanent
          ? context.tr(Str.problemPodFailed)
          : context.tr(Str.uploadPending),
      style: TextStyle(
        fontSize: 11,
        color: result.permanent ? Theme.of(context).colorScheme.error : null,
      ),
    );
  }
  if (!q.hasIssues) {
    return Text(context.tr(Str.qualityOk),
        style: const TextStyle(fontSize: 11, color: Color(0xFF16A34A)));
  }
  final String issues = q.issues.isEmpty
      ? context.tr(Str.qualityIssuesTitle)
      : q.issues.map(context.l10n.qualityIssue).join(', ');
  return Text(issues,
      style: TextStyle(fontSize: 11, color: Theme.of(context).colorScheme.error));
}

class _PodThumb extends StatelessWidget {
  const _PodThumb({
    required this.pod,
    required this.result,
    required this.onRetake,
    required this.onRemove,
  });

  final OutboxPod pod;
  final PodUploadEvent? result;
  final VoidCallback onRetake;
  final VoidCallback onRemove;

  @override
  Widget build(BuildContext context) {
    final bool issues = result?.quality?.hasIssues ?? false;
    final ColorScheme scheme = Theme.of(context).colorScheme;
    return SizedBox(
      width: 104,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Stack(
            children: <Widget>[
              Container(
                width: 104,
                height: 104,
                decoration: BoxDecoration(
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(
                    color: issues ? scheme.error : scheme.outlineVariant,
                    width: issues ? 3.0 : 1.0,
                  ),
                ),
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(7),
                  child: Image.file(
                    File(pod.filePath),
                    fit: BoxFit.cover,
                    cacheWidth: 300,
                    errorBuilder: (_, __, ___) =>
                        const Center(child: Icon(Icons.broken_image_outlined)),
                  ),
                ),
              ),
              Positioned(
                right: 0,
                top: 0,
                child: IconButton(
                  visualDensity: VisualDensity.compact,
                  tooltip: context.tr(Str.removePhoto),
                  onPressed: onRemove,
                  icon: const Icon(Icons.close, color: Colors.white, size: 18),
                  style: IconButton.styleFrom(backgroundColor: Colors.black54),
                ),
              ),
            ],
          ),
          const SizedBox(height: 2),
          Text(podStamp(context, pod),
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.labelSmall),
          podQualityBadge(context, result),
          if (issues)
            TextButton.icon(
              onPressed: onRetake,
              style: TextButton.styleFrom(
                padding: EdgeInsets.zero,
                visualDensity: VisualDensity.compact,
              ),
              icon: const Icon(Icons.replay, size: 16),
              label: Text(context.tr(Str.retake)),
            ),
        ],
      ),
    );
  }
}

class _SignaturePreview extends StatelessWidget {
  const _SignaturePreview({
    required this.png,
    required this.pod,
    required this.result,
    required this.onResign,
    required this.onClear,
  });

  final Uint8List png;
  final OutboxPod pod;
  final PodUploadEvent? result;
  final VoidCallback onResign;
  final VoidCallback onClear;

  @override
  Widget build(BuildContext context) {
    final bool issues = result?.quality?.hasIssues ?? false;
    final ColorScheme scheme = Theme.of(context).colorScheme;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        Container(
          height: 120,
          width: double.infinity,
          decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(8),
            border: Border.all(
              color: issues ? scheme.error : scheme.outlineVariant,
              width: issues ? 3.0 : 1.0,
            ),
          ),
          child: Image.memory(png, fit: BoxFit.contain),
        ),
        const SizedBox(height: 4),
        Row(
          children: <Widget>[
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Text(podStamp(context, pod),
                      style: Theme.of(context).textTheme.labelSmall),
                  podQualityBadge(context, result),
                ],
              ),
            ),
            TextButton(
              onPressed: onClear,
              child: Text(context.tr(Str.clearSignature)),
            ),
            TextButton(
              onPressed: onResign,
              child: Text(context.tr(Str.retake)),
            ),
          ],
        ),
      ],
    );
  }
}
