import 'package:flutter/material.dart';

import '../../api/models.dart';
import '../../l10n/localizations.dart';
import 'common.dart';

/// Colors per stop status, shared by the list, the detail screen and the map
/// (the map needs `#RRGGBB` strings).
abstract final class StopPalette {
  static const Map<String, int> _argb = <String, int>{
    StopStatus.pending: 0xFF64748B,
    StopStatus.enRoute: 0xFF2563EB,
    StopStatus.arrived: 0xFFF59E0B,
    StopStatus.completed: 0xFF16A34A,
    StopStatus.failed: 0xFFDC2626,
    StopStatus.cancelled: 0xFF9CA3AF,
    StopStatus.skipped: 0xFF7C3AED,
  };

  static Color color(String status) => Color(_argb[status] ?? 0xFF64748B);

  static String hex(String status) {
    final int argb = _argb[status] ?? 0xFF64748B;
    return '#${(argb & 0xFFFFFF).toRadixString(16).padLeft(6, '0')}';
  }

  static const Color cod = Color(0xFFB45309);
  static const Color frozen = Color(0xFF0EA5E9);
  static const Color pendingSync = Color(0xFF6D28D9);
}

class StopStatusChip extends StatelessWidget {
  const StopStatusChip({super.key, required this.status});

  final String status;

  @override
  Widget build(BuildContext context) {
    return Pill(
      label: context.l10n.stopStatus(status),
      color: StopPalette.color(status),
    );
  }
}

/// Numbered circle colored by status.
class SequenceBadge extends StatelessWidget {
  const SequenceBadge({super.key, required this.stop, this.size = 36});

  final DriverStop stop;
  final double size;

  @override
  Widget build(BuildContext context) {
    final Color color = StopPalette.color(stop.status);
    final IconData? icon = stop.kind == StopKind.breakStop
        ? Icons.free_breakfast_outlined
        : stop.kind == StopKind.depotReload
            ? Icons.warehouse_outlined
            : null;
    return Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: BoxDecoration(color: color, shape: BoxShape.circle),
      child: icon != null
          ? Icon(icon, size: size * 0.5, color: Colors.white)
          : Text(
              '${stop.sequence}',
              style: TextStyle(
                color: Colors.white,
                fontWeight: FontWeight.bold,
                fontSize: size * 0.4,
              ),
            ),
    );
  }
}
