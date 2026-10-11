import 'package:flutter/material.dart';

/// Minimal Markdown renderer for the consent text (`body_markdown`):
/// headings (#, ##, ###), bullet and numbered lists, paragraphs, **bold**
/// and [links](url) rendered as plain text. Avoids an extra dependency.
class MarkdownText extends StatelessWidget {
  const MarkdownText(this.markdown, {super.key});

  final String markdown;

  static final RegExp _bullet = RegExp(r'^\s*[-*+]\s+');
  static final RegExp _numbered = RegExp(r'^\s*(\d+)[.)]\s+');
  static final RegExp _link = RegExp(r'\[([^\]]+)\]\(([^)]+)\)');

  @override
  Widget build(BuildContext context) {
    final TextTheme text = Theme.of(context).textTheme;
    final List<Widget> children = <Widget>[];
    for (final String raw in markdown.replaceAll('\r\n', '\n').split('\n')) {
      final String line = raw.trimRight();
      if (line.trim().isEmpty) {
        children.add(const SizedBox(height: 8));
        continue;
      }
      if (line.startsWith('### ')) {
        children.add(_heading(line.substring(4), text.titleSmall));
      } else if (line.startsWith('## ')) {
        children.add(_heading(line.substring(3), text.titleMedium));
      } else if (line.startsWith('# ')) {
        children.add(_heading(line.substring(2), text.titleLarge));
      } else if (_bullet.hasMatch(line)) {
        children.add(_listItem('•', line.replaceFirst(_bullet, ''), text));
      } else if (_numbered.hasMatch(line)) {
        final RegExpMatch m = _numbered.firstMatch(line)!;
        children.add(
            _listItem('${m.group(1)}.', line.replaceFirst(_numbered, ''), text));
      } else {
        children.add(Padding(
          padding: const EdgeInsets.symmetric(vertical: 2),
          child: Text.rich(_inline(line, text.bodyMedium)),
        ));
      }
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: children,
    );
  }

  Widget _heading(String value, TextStyle? style) => Padding(
        padding: const EdgeInsets.only(top: 8, bottom: 4),
        child: Text.rich(_inline(value, style)),
      );

  Widget _listItem(String marker, String value, TextTheme text) => Padding(
        padding: const EdgeInsets.only(left: 8, top: 2, bottom: 2),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            SizedBox(
              width: 22,
              child: Text(marker, style: text.bodyMedium),
            ),
            Expanded(child: Text.rich(_inline(value, text.bodyMedium))),
          ],
        ),
      );

  /// Splits on `**` so every odd segment is bold.
  TextSpan _inline(String value, TextStyle? base) {
    final String plain =
        value.replaceAllMapped(_link, (Match m) => m.group(1) ?? '');
    final List<String> parts = plain.split('**');
    return TextSpan(
      style: base,
      children: <InlineSpan>[
        for (int i = 0; i < parts.length; i++)
          TextSpan(
            text: parts[i],
            style: i.isOdd ? const TextStyle(fontWeight: FontWeight.bold) : null,
          ),
      ],
    );
  }
}
