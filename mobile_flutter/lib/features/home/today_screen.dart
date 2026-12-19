import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme/app_theme.dart';
import '../../data/amenities.dart';
import '../../data/local/app_database.dart';
import '../../data/work_status.dart';
import '../../data/sync/sync_service.dart';
import '../../shared/overview_grid.dart';
import '../../shared/widgets.dart';
import '../allocations/allocation_screen.dart';
import '../contracts/contract_filters.dart';
import '../notifications/notifications_screen.dart';
import '../settings/settings_screen.dart';

class TodayScreen extends ConsumerStatefulWidget {
  const TodayScreen({
    required this.onReports,
    required this.onAssistant,
    super.key,
  });

  final VoidCallback onReports;
  final VoidCallback onAssistant;

  @override
  ConsumerState<TodayScreen> createState() => _TodayScreenState();
}

class _PortfolioData {
  const _PortfolioData({
    required this.stations,
    required this.units,
    required this.runningPublicity,
    required this.works,
    required this.amenities,
    required this.openWorks,
    required this.expiringContracts,
    required this.pendingSync,
    required this.unreadNotifications,
    required this.profileName,
  });

  final int stations;
  final int units;
  final int runningPublicity;
  final int works;
  final int amenities;
  final int openWorks;
  final int expiringContracts;
  final int pendingSync;
  final int unreadNotifications;
  final String profileName;
}

class _TodayScreenState extends ConsumerState<TodayScreen> {
  late Future<_PortfolioData> _data;

  @override
  void initState() {
    super.initState();
    _data = _load();
  }

  Future<_PortfolioData> _load() async {
    final database = ref.read(databaseProvider);
    final rows = await database.stationOverviewRows();
    final units = await database.cateringUnits();
    final register = await database.portfolioWorks();
    final runningPublicity = filterPublicityContracts(
      await database.publicityContracts(),
    );
    var amenities = 0;
    var expiringContracts = 0;
    final now = DateTime.now();
    final today = DateTime(now.year, now.month, now.day);
    final threshold = today.add(const Duration(days: 30));
    for (final item in [
      ...filterCateringContracts(units),
      ...runningPublicity,
    ]) {
      final date = _date(
        item['valid_to'] ?? item['contract_to'] ?? item['period']?['end'],
      );
      if (date != null && !date.isBefore(today) && !date.isAfter(threshold)) {
        expiringContracts++;
      }
    }

    for (final row in rows) {
      final detail = row['_station_detail'];
      if (detail is! Map) continue;
      amenities += stationAmenities(detail['amenities']).length;
    }

    final profile = await database.metadata('profile_name');
    return _PortfolioData(
      stations: rows.length,
      units: units.length,
      runningPublicity: runningPublicity.length,
      works: register.length,
      amenities: amenities,
      openWorks: register.where((row) => !isWorkComplete(row)).length,
      expiringContracts: expiringContracts,
      pendingSync: await database.pendingCount(),
      unreadNotifications: await database.unreadNotificationCount(),
      profileName: profile?.trim().isNotEmpty == true
          ? profile!
          : 'Rail officer',
    );
  }

  void _refresh() {
    if (mounted) setState(() => _data = _load());
  }

  @override
  Widget build(BuildContext context) {
    ref.listen(syncControllerProvider, (_, __) => _refresh());
    return RefreshIndicator(
      onRefresh: () =>
          ref.read(syncControllerProvider.notifier).refreshFromServer(),
      child: FutureBuilder<_PortfolioData>(
        future: _data,
        builder: (context, snapshot) {
          if (snapshot.connectionState == ConnectionState.waiting &&
              !snapshot.hasData) {
            return const GlassLoadingList(itemCount: 6);
          }
          if (snapshot.hasError) {
            return ErrorPane(error: snapshot.error!, retry: _refresh);
          }
          final data = snapshot.data!;
          return ListView(
            physics: const ClampingScrollPhysics(),
            padding: const EdgeInsets.fromLTRB(20, 18, 20, 24),
            children: [
              _PortfolioHeader(
                name: data.profileName,
                notifications: data.unreadNotifications,
                onMenu: () => showGlassBottomSheet<void>(
                  context,
                  builder: (_) => HomeActionsSheet(
                    onAssistant: widget.onAssistant,
                    onFetchLatest: () => ref
                        .read(syncControllerProvider.notifier)
                        .refreshFromServer(),
                    onSync: () =>
                        ref.read(syncControllerProvider.notifier).synchronize(),
                  ),
                ).then((_) => _refresh()),
                onNotifications: () => showGlassBottomSheet<void>(
                  context,
                  builder: (_) => const NotificationsSheet(),
                ).then((_) => _refresh()),
              ),
              const SizedBox(height: 18),
              const AllocationLink(),
              const SizedBox(height: 12),
              Row(
                children: [
                  Expanded(
                    child: Text(
                      'Dashboard',
                      style: Theme.of(context).textTheme.titleLarge?.copyWith(
                        fontWeight: FontWeight.w900,
                      ),
                    ),
                  ),
                  TextButton(
                    onPressed: widget.onReports,
                    style: TextButton.styleFrom(
                      padding: const EdgeInsets.only(left: 8),
                    ),
                    child: const Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text('Reports'),
                        Icon(Icons.chevron_right_rounded, size: 18),
                      ],
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 6),
              OverviewGrid(
                metrics: [
                  OverviewMetric(
                    'Stations',
                    data.stations,
                    Icons.train_rounded,
                    AppPalette.royalBlue,
                  ),
                  OverviewMetric(
                    'Amenities',
                    data.amenities,
                    Icons.accessibility_new_rounded,
                    AppPalette.cyan,
                  ),
                  OverviewMetric(
                    'Catering units',
                    data.units,
                    Icons.storefront_rounded,
                    AppPalette.indigo,
                  ),
                  OverviewMetric(
                    'Running publicity',
                    data.runningPublicity,
                    Icons.campaign_rounded,
                    AppPalette.teal,
                  ),
                  OverviewMetric(
                    'Works',
                    data.works,
                    Icons.construction_rounded,
                    AppPalette.amber,
                  ),
                  OverviewMetric(
                    'Open works',
                    data.openWorks,
                    Icons.pending_actions_rounded,
                    AppPalette.red,
                  ),
                ],
              ),
              const SizedBox(height: 18),
              _AttentionPanel(data: data),
            ],
          );
        },
      ),
    );
  }
}

class _PortfolioHeader extends StatelessWidget {
  const _PortfolioHeader({
    required this.name,
    required this.notifications,
    required this.onMenu,
    required this.onNotifications,
  });

  final String name;
  final int notifications;
  final VoidCallback onMenu;
  final VoidCallback onNotifications;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        AppIconButton(
          tooltip: 'Menu and settings',
          icon: Icons.tune_rounded,
          onPressed: onMenu,
        ),
        const SizedBox(width: 14),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'SBC NAV  ·  SBC DIVISION',
                style: Theme.of(context).textTheme.labelMedium?.copyWith(
                  letterSpacing: 1.1,
                  fontWeight: FontWeight.w900,
                  color: AppPalette.teal,
                ),
              ),
              const SizedBox(height: 3),
              Text(
                'Welcome, $name',
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: Theme.of(
                  context,
                ).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w900),
              ),
            ],
          ),
        ),
        Stack(
          clipBehavior: Clip.none,
          children: [
            AppIconButton(
              tooltip: 'Notifications',
              icon: Icons.notifications_none_rounded,
              onPressed: onNotifications,
            ),
            if (notifications > 0)
              Positioned(
                right: -1,
                top: -2,
                child: Container(
                  padding: const EdgeInsets.all(4),
                  decoration: const BoxDecoration(
                    color: AppPalette.red,
                    shape: BoxShape.circle,
                  ),
                  child: Text(
                    notifications > 9 ? '9+' : '$notifications',
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 9,
                      fontWeight: FontWeight.w900,
                    ),
                  ),
                ),
              ),
          ],
        ),
      ],
    );
  }
}

class _AttentionPanel extends StatelessWidget {
  const _AttentionPanel({required this.data});
  final _PortfolioData data;
  @override
  Widget build(BuildContext context) => GlassPanel(
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Text(
          'Needs attention',
          style: TextStyle(fontSize: 17, fontWeight: FontWeight.w900),
        ),
        const SizedBox(height: 10),
        _AttentionRow(
          icon: Icons.event_busy_rounded,
          label: 'Contracts expiring within 30 days',
          value: data.expiringContracts,
          tone: AppPalette.red,
        ),
        if (data.pendingSync > 0)
          _AttentionRow(
            icon: Icons.cloud_upload_rounded,
            label: 'Changes waiting to sync',
            value: data.pendingSync,
            tone: AppPalette.cyan,
          ),
      ],
    ),
  );
}

class _AttentionRow extends StatelessWidget {
  const _AttentionRow({
    required this.icon,
    required this.label,
    required this.value,
    required this.tone,
  });
  final IconData icon;
  final String label;
  final int value;
  final Color tone;
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 3),
    child: Row(
      children: [
        Icon(icon, size: 19, color: tone),
        const SizedBox(width: 9),
        Expanded(child: Text(label)),
        StatusBadge('$value', tone: tone),
      ],
    ),
  );
}

DateTime? _date(Object? value) => DateTime.tryParse('${value ?? ''}');
