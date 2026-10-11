import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:signature/signature.dart';

import '../../l10n/localizations.dart';
import '../widgets/common.dart';

/// Full-screen signature pad (no surrounding scroll view, so strokes are
/// never stolen by scrolling). Pops with the PNG bytes, or null.
class SignaturePadScreen extends StatefulWidget {
  const SignaturePadScreen({super.key});

  @override
  State<SignaturePadScreen> createState() => _SignaturePadScreenState();
}

class _SignaturePadScreenState extends State<SignaturePadScreen> {
  final SignatureController _controller = SignatureController(
    penStrokeWidth: 3,
    penColor: Colors.black,
    exportBackgroundColor: Colors.white,
  );
  bool _exporting = false;

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  Future<void> _done() async {
    if (_controller.isEmpty) {
      showSnack(context, context.tr(Str.signHere));
      return;
    }
    setState(() => _exporting = true);
    final Uint8List? png = await _controller.toPngBytes();
    if (!mounted) return;
    setState(() => _exporting = false);
    if (png == null) {
      showSnack(context, context.tr(Str.unknownError));
      return;
    }
    Navigator.of(context).pop(png);
  }

  @override
  Widget build(BuildContext context) {
    final ThemeData theme = Theme.of(context);
    return Scaffold(
      appBar: AppBar(
        title: Text(context.tr(Str.signature)),
        actions: <Widget>[
          TextButton.icon(
            onPressed: _controller.clear,
            icon: const Icon(Icons.restart_alt),
            label: Text(context.tr(Str.clearSignature)),
          ),
        ],
      ),
      body: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
            child: Text(context.tr(Str.signHere),
                style: theme.textTheme.titleSmall),
          ),
          Expanded(
            child: Container(
              margin: const EdgeInsets.fromLTRB(12, 0, 12, 12),
              decoration: BoxDecoration(
                color: Colors.white,
                border: Border.all(color: theme.colorScheme.outline),
                borderRadius: BorderRadius.circular(8),
              ),
              child: ClipRRect(
                borderRadius: BorderRadius.circular(8),
                child: LayoutBuilder(
                  builder: (BuildContext context, BoxConstraints constraints) {
                    return Signature(
                      controller: _controller,
                      width: constraints.maxWidth,
                      height: constraints.maxHeight,
                      backgroundColor: Colors.white,
                    );
                  },
                ),
              ),
            ),
          ),
        ],
      ),
      bottomNavigationBar: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 12),
          child: FilledButton.icon(
            onPressed: _exporting ? null : _done,
            icon: const Icon(Icons.check),
            label: Text(context.tr(Str.confirm)),
          ),
        ),
      ),
    );
  }
}
