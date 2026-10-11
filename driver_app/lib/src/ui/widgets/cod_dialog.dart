import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../api/models.dart';
import '../../l10n/localizations.dart';
import '../../state/stop_actions.dart';
import '../../util/time_format.dart';
import 'common.dart';

/// Parses an IDR amount typed by the driver ("150.000", "150000").
int? parseIdr(String text) {
  final String digits = text.replaceAll(RegExp(r'[^0-9]'), '');
  if (digits.isEmpty || digits.length > 12) return null;
  return int.tryParse(digits);
}

/// "Collect COD" dialog: amount (prefilled with the expected amount) and
/// payment method. Resolves to null when cancelled.
Future<CodPayment?> showCodDialog(BuildContext context,
    {required int expectedAmount}) {
  return showDialog<CodPayment>(
    context: context,
    builder: (BuildContext _) => _CodDialog(expectedAmount: expectedAmount),
  );
}

class _CodDialog extends StatefulWidget {
  const _CodDialog({required this.expectedAmount});

  final int expectedAmount;

  @override
  State<_CodDialog> createState() => _CodDialogState();
}

class _CodDialogState extends State<_CodDialog> {
  late final TextEditingController _amount =
      TextEditingController(text: '${widget.expectedAmount}');
  String _method = CodMethods.all.first;
  String? _error;

  @override
  void dispose() {
    _amount.dispose();
    super.dispose();
  }

  void _submit() {
    final int? amount = parseIdr(_amount.text);
    if (amount == null || amount <= 0) {
      setState(() => _error = context.tr(Str.invalidAmount));
      return;
    }
    Navigator.of(context).pop(CodPayment(amount: amount, method: _method));
  }

  @override
  Widget build(BuildContext context) {
    final int? typed = parseIdr(_amount.text);
    final bool mismatch = typed != null && typed != widget.expectedAmount;
    return AlertDialog(
      title: Text(context.tr(Str.collectCodTitle)),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            Text(
              context.tr(Str.codToCollect,
                  <String, Object?>{'amount': formatIdr(widget.expectedAmount)}),
              style: Theme.of(context).textTheme.titleMedium,
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _amount,
              keyboardType: TextInputType.number,
              inputFormatters: <TextInputFormatter>[
                FilteringTextInputFormatter.digitsOnly,
              ],
              decoration: InputDecoration(
                labelText: context.tr(Str.amountLabel),
                prefixText: 'Rp ',
                errorText: _error,
                border: const OutlineInputBorder(),
              ),
              onChanged: (_) => setState(() => _error = null),
            ),
            if (mismatch) ...<Widget>[
              const SizedBox(height: 6),
              Text(
                context.tr(Str.codAmountMismatch, <String, Object?>{
                  'amount': formatIdr(widget.expectedAmount),
                }),
                style: TextStyle(color: Theme.of(context).colorScheme.error),
              ),
            ],
            const SizedBox(height: 12),
            Text(context.tr(Str.codMethod),
                style: Theme.of(context).textTheme.labelLarge),
            const SizedBox(height: 6),
            ChoiceChips<String>(
              values: CodMethods.all,
              selected: _method,
              labelOf: context.l10n.codMethod,
              onSelected: (String v) => setState(() => _method = v),
            ),
          ],
        ),
      ),
      actions: <Widget>[
        TextButton(
          onPressed: () => Navigator.of(context).pop(),
          child: Text(context.tr(Str.cancel)),
        ),
        FilledButton(onPressed: _submit, child: Text(context.tr(Str.confirm))),
      ],
    );
  }
}
