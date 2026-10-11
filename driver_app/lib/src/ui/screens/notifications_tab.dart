import 'dart:async';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../api/models.dart';
import '../../l10n/localizations.dart';
import '../../state/notifications_controller.dart';
import '../../util/time_format.dart';
import '../widgets/common.dart';

/// Driver inbox (`GET /driver/notifications`), polled with the route.
class NotificationsTab extends StatefulWidget {
  const NotificationsTab({super.key});

  @override
  State<NotificationsTab> createState() => _NotificationsTabState();
}

class _NotificationsTabState extends State<NotificationsTab> {
  late final NotificationsController _controller;

  @override
  void initState() {
    super.initState();
    _controller = context.read<NotificationsController>();
    unawaited(_controller.poll());
  }

  @override
  void dispose() {
    // Opening the inbox marks everything as read when leaving it.
    unawaited(_controller.markAllRead());
    super.dispose();
  }

  IconData _icon(String kind) {
    switch (kind) {
      case 'route_changed':
        return Icons.alt_route;
      case 'stop_added':
        return Icons.add_location_alt_outlined;
      case 'stop_removed':
        return Icons.wrong_location_outlined;
      default:
        return Icons.chat_bubble_outline;
    }
  }

  @override
  Widget build(BuildContext context) {
    final NotificationsController notifications =
        context.watch<NotificationsController>();
    final List<DriverNotification> items = notifications.items;
    final ThemeData theme = Theme.of(context);

    return RefreshIndicator(
      onRefresh: notifications.poll,
      child: items.isEmpty
          ? ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              children: <Widget>[
                if (notifications.loading) const LinearProgressIndicator(),
                EmptyState(
                  icon: Icons.notifications_none,
                  title: context.tr(Str.noNotifications),
                  body: notifications.error == null
                      ? null
                      : apiErrorText(context, notifications.error!),
                ),
              ],
            )
          : ListView.separated(
              physics: const AlwaysScrollableScrollPhysics(),
              itemCount: items.length,
              separatorBuilder: (_, __) => const Divider(height: 1),
              itemBuilder: (BuildContext context, int i) {
                final DriverNotification n = items[i];
                return ListTile(
                  leading: CircleAvatar(
                    backgroundColor: n.isRead
                        ? theme.colorScheme.surfaceContainerHighest
                        : theme.colorScheme.primaryContainer,
                    child: Icon(_icon(n.kind), size: 20),
                  ),
                  title: Text(
                    n.title,
                    style: TextStyle(
                      fontWeight: n.isRead ? FontWeight.normal : FontWeight.w600,
                    ),
                  ),
                  subtitle: Text(
                    '${n.body}\n${formatDateTime(n.createdAt, context.l10n.languageCode)}',
                  ),
                  isThreeLine: true,
                );
              },
            ),
    );
  }
}
