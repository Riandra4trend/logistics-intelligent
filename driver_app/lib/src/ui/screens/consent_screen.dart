import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../api/api_client.dart';
import '../../api/api_exception.dart';
import '../../api/models.dart';
import '../../l10n/localizations.dart';
import '../../state/session_controller.dart';
import '../../state/settings_controller.dart';
import '../widgets/common.dart';
import '../widgets/markdown_text.dart';

/// UU PDP consent (`GET /public/consent/driver?lang=`). With
/// [requireAcceptance] the driver must accept before going on duty; the
/// screen pops `true` when accepted. Without it, it is the privacy notice.
class ConsentScreen extends StatefulWidget {
  const ConsentScreen({super.key, this.requireAcceptance = false});

  final bool requireAcceptance;

  @override
  State<ConsentScreen> createState() => _ConsentScreenState();
}

class _ConsentScreenState extends State<ConsentScreen> {
  ConsentText? _text;
  Object? _error;
  bool _loading = true;
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _load());
  }

  Future<void> _load() async {
    final ApiClient api = context.read<ApiClient>();
    final String lang = context.read<SettingsController>().languageCode;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final ConsentText text = await api.getConsentText(lang);
      if (!mounted) return;
      setState(() {
        _text = text;
        _loading = false;
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e;
        _loading = false;
      });
    }
  }

  Future<void> _accept() async {
    final SessionController session = context.read<SessionController>();
    final String? version =
        session.requiredConsentVersion ?? _text?.version;
    if (version == null || version.isEmpty) return;
    setState(() => _saving = true);
    await session.acceptConsent(version);
    if (!mounted) return;
    Navigator.of(context).pop(true);
  }

  @override
  Widget build(BuildContext context) {
    final ThemeData theme = Theme.of(context);
    final SessionController session = context.watch<SessionController>();
    final ConsentText? text = _text;
    final String? accepted = session.acceptedConsentVersion;

    return Scaffold(
      appBar: AppBar(
        title: Text(context.tr(widget.requireAcceptance
            ? Str.consentTitle
            : Str.privacyNotice)),
      ),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: <Widget>[
          Card(
            color: theme.colorScheme.primaryContainer,
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Icon(Icons.location_on_outlined,
                      color: theme.colorScheme.onPrimaryContainer),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Text(
                      context.tr(Str.consentLocationNotice),
                      style: TextStyle(
                          color: theme.colorScheme.onPrimaryContainer),
                    ),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 16),
          if (_loading)
            const Padding(
              padding: EdgeInsets.all(32),
              child: Center(child: CircularProgressIndicator()),
            )
          else if (text == null)
            EmptyState(
              icon: Icons.cloud_off,
              title: context.tr(Str.consentLoadFailed),
              body: _error == null ? null : apiErrorText(context, _error!),
              action: OutlinedButton(
                onPressed: _load,
                child: Text(context.tr(Str.retry)),
              ),
            )
          else ...<Widget>[
            Text(text.title, style: theme.textTheme.titleLarge),
            const SizedBox(height: 4),
            Text(
              context.tr(Str.consentVersion, <String, Object?>{'v': text.version}),
              style: theme.textTheme.labelMedium,
            ),
            const SizedBox(height: 12),
            MarkdownText(text.bodyMarkdown),
          ],
          if (accepted != null) ...<Widget>[
            const SizedBox(height: 16),
            Row(
              children: <Widget>[
                const Icon(Icons.verified_user_outlined, size: 18),
                const SizedBox(width: 6),
                Text(context.tr(
                    Str.consentAcceptedVersion, <String, Object?>{'v': accepted})),
              ],
            ),
          ],
          const SizedBox(height: 80),
        ],
      ),
      bottomNavigationBar: widget.requireAcceptance
          ? SafeArea(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
                child: Row(
                  children: <Widget>[
                    Expanded(
                      child: OutlinedButton(
                        onPressed: _saving
                            ? null
                            : () => Navigator.of(context).pop(false),
                        child: Text(context.tr(Str.consentDecline)),
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: FilledButton(
                        onPressed: text == null || _saving ? null : _accept,
                        child: Text(context.tr(Str.consentAccept)),
                      ),
                    ),
                  ],
                ),
              ),
            )
          : null,
    );
  }
}
