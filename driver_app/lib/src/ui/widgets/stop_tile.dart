import 'package:flutter/material.dart';

import '../../api/models.dart';
import '../../l10n/localizations.dart';
import '../../util/time_format.dart';
import 'common.dart';
import 'status_chip.dart';

/// Display color per service-type code (LG-FR-10).
Color serviceTypeColor(String code) {
  switch (code) {
    case 'express':
      return const Color(0xFFEA580C);
    case 'same_day':
      return const Color(0xFF2563EB);
    case 'vip':
      return const Color(0xFF9333EA);
    case 'fragile':
      return const Color(0xFFDC2626);
    case 'time_sensitive':
      return const Color(0xFFDB2777);
    default:
      return const Color(0xFF475569);
  }
}

String serviceTypeLabel(String code) =>
    code.replaceAll('_', ' ').toUpperCase();

/// One row of the ordered stop list.
class StopTile extends StatelessWidget {
  const StopTile({
    super.key,
    required this.stop,
    required this.isNext,
    required this.onTap,
  });

  final DriverStop stop;
  final bool isNext;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final ThemeData theme = Theme.of(context);
    final bool finished = stop.isFinished || stop.status == StopStatus.cancelled;
    final String? serviceType = stop.serviceType;
    final String place =
        (stop.areaName != null && stop.areaName!.isNotEmpty)
            ? '${stop.areaName} · ${stop.address}'
            : stop.address;

    return Material(
      color: isNext
          ? theme.colorScheme.primaryContainer.withValues(alpha: 0.35)
          : Colors.transparent,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              SequenceBadge(stop: stop),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: <Widget>[
                    Text(
                      stop.title,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: theme.textTheme.titleSmall?.copyWith(
                        decoration: stop.status == StopStatus.cancelled
                            ? TextDecoration.lineThrough
                            : null,
                        color: finished ? theme.colorScheme.outline : null,
                      ),
                    ),
                    Text(
                      place,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: theme.textTheme.bodySmall,
                    ),
                    const SizedBox(height: 6),
                    Wrap(
                      spacing: 6,
                      runSpacing: 4,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: <Widget>[
                        StopStatusChip(status: stop.status),
                        if (stop.kind != StopKind.delivery)
                          Pill(
                            label: context.l10n.stopKind(stop.kind),
                            color: const Color(0xFF0F766E),
                          ),
                        if (serviceType != null && serviceType.isNotEmpty)
                          Pill(
                            label: serviceTypeLabel(serviceType),
                            color: serviceTypeColor(serviceType),
                          ),
                        if (stop.hasCod)
                          Pill(
                            icon: Icons.payments_outlined,
                            label:
                                '${context.tr(Str.codBadge)} ${formatIdr(stop.codAmount)}',
                            color: StopPalette.cod,
                          ),
                        if (stop.frozen)
                          Tooltip(
                            message: context.tr(Str.frozenHint),
                            child: const Icon(Icons.ac_unit,
                                size: 16, color: StopPalette.frozen),
                          ),
                        if (stop.locked)
                          Tooltip(
                            message: context.tr(Str.lockedHint),
                            child: Icon(Icons.lock_outline,
                                size: 16, color: theme.colorScheme.outline),
                          ),
                        if (stop.hasPendingSync)
                          Tooltip(
                            message: context.tr(Str.pendingSync),
                            child: const Icon(Icons.cloud_upload_outlined,
                                size: 16, color: StopPalette.pendingSync),
                          ),
                      ],
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Column(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: <Widget>[
                  Text(
                    finished
                        ? formatTime(stop.actualDeparture ?? stop.actualArrival)
                        : formatTime(stop.eta ?? stop.plannedArrival),
                    style: theme.textTheme.titleSmall,
                  ),
                  if (stop.windowStart != null || stop.windowEnd != null)
                    Text(
                      formatWindow(stop.windowStart, stop.windowEnd),
                      style: theme.textTheme.bodySmall,
                    ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
