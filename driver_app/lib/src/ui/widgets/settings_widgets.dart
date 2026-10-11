import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../api/api_client.dart';
import '../../config.dart';
import '../../l10n/localizations.dart';
import '../../state/session_controller.dart';
import '../../state/settings_controller.dart';
import 'common.dart';

/// ID / EN switch.
class LanguageSelector extends StatelessWidget {
  const LanguageSelector({super.key});

  @override
  Widget build(BuildContext context) {
    final SettingsController settings = context.watch<SettingsController>();
    return SegmentedButton<String>(
      showSelectedIcon: false,
      segments: <ButtonSegment<String>>[
        ButtonSegment<String>(
          value: 'id',
          label: Text(context.tr(Str.langIndonesian)),
        ),
        ButtonSegment<String>(
          value: 'en',
          label: Text(context.tr(Str.langEnglish)),
        ),
      ],
      selected: <String>{settings.languageCode},
      onSelectionChanged: (Set<String> selection) {
        if (selection.isNotEmpty) settings.setLanguage(selection.first);
      },
    );
  }
}

/// Edits the backend base URL (default `http://10.0.2.2:8000/api/v1`).
Future<void> showServerUrlDialog(BuildContext context) async {
  final SettingsController settings = context.read<SettingsController>();
  final bool signedIn = context.read<SessionController>().isSignedIn;
  final String? url = await showUrlDialog(
    context,
    title: context.tr(Str.serverUrl),
    initial: settings.baseUrl,
    hint: context.tr(Str.serverUrlHint),
    defaultValue: AppConfig.defaultBaseUrl,
    warning: signedIn ? context.tr(Str.serverChangeWarning) : null,
  );
  if (url == null) return;
  await settings.setBaseUrl(ApiClient.normalizeBaseUrl(url));
  if (context.mounted) showSnack(context, context.tr(Str.serverUrlSaved));
}

/// Edits the MapLibre style URL.
Future<void> showMapStyleDialog(BuildContext context) async {
  final SettingsController settings = context.read<SettingsController>();
  final String? url = await showUrlDialog(
    context,
    title: context.tr(Str.mapStyleUrl),
    initial: settings.mapStyleUrl,
    hint: AppConfig.defaultMapStyleUrl,
    defaultValue: AppConfig.defaultMapStyleUrl,
  );
  if (url == null) return;
  await settings.setMapStyleUrl(url);
}

/// Generic URL editor; resolves to the new value or null when cancelled.
Future<String?> showUrlDialog(
  BuildContext context, {
  required String title,
  required String initial,
  required String hint,
  required String defaultValue,
  String? warning,
}) {
  return showDialog<String>(
    context: context,
    builder: (BuildContext ctx) => _UrlDialog(
      title: title,
      initial: initial,
      hint: hint,
      defaultValue: defaultValue,
      warning: warning,
    ),
  );
}

class _UrlDialog extends StatefulWidget {
  const _UrlDialog({
    required this.title,
    required this.initial,
    required this.hint,
    required this.defaultValue,
    this.warning,
  });

  final String title;
  final String initial;
  final String hint;
  final String defaultValue;
  final String? warning;

  @override
  State<_UrlDialog> createState() => _UrlDialogState();
}

class _UrlDialogState extends State<_UrlDialog> {
  late final TextEditingController _controller =
      TextEditingController(text: widget.initial);
  String? _error;

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  void _save() {
    final String value = _controller.text.trim();
    if (!ApiClient.isValidBaseUrl(value)) {
      setState(() => _error = context.tr(Str.invalidUrl));
      return;
    }
    Navigator.of(context).pop(value);
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Text(widget.title),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          TextField(
            controller: _controller,
            keyboardType: TextInputType.url,
            autocorrect: false,
            decoration: InputDecoration(
              hintText: widget.hint,
              errorText: _error,
              border: const OutlineInputBorder(),
            ),
            onChanged: (_) {
              if (_error != null) setState(() => _error = null);
            },
            onSubmitted: (_) => _save(),
          ),
          if (widget.warning != null) ...<Widget>[
            const SizedBox(height: 8),
            Text(
              widget.warning!,
              style: TextStyle(color: Theme.of(context).colorScheme.error),
            ),
          ],
        ],
      ),
      actions: <Widget>[
        TextButton(
          onPressed: () => _controller.text = widget.defaultValue,
          child: Text(context.tr(Str.resetDefault)),
        ),
        TextButton(
          onPressed: () => Navigator.of(context).pop(),
          child: Text(context.tr(Str.cancel)),
        ),
        FilledButton(onPressed: _save, child: Text(context.tr(Str.save))),
      ],
    );
  }
}
