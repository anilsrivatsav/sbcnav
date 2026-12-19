import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import 'widgets.dart';

class OverviewMetric {
  const OverviewMetric(this.label, this.value, this.icon, this.tone);

  final String label;
  final int value;
  final IconData icon;
  final Color tone;
}

/// Keep complete rows aligned while allowing labels to grow with system text.
class OverviewGrid extends StatelessWidget {
  const OverviewGrid({required this.metrics, super.key});

  final List<OverviewMetric> metrics;
  static final _number = NumberFormat.decimalPattern('en_IN');

  @override
  Widget build(BuildContext context) {
    final scale = MediaQuery.textScalerOf(context).scale(14) / 14;
    return LayoutBuilder(
      builder: (context, constraints) {
        final available = constraints.maxWidth / scale.clamp(1.0, 2.0);
        final columns = available >= 1060
            ? 6
            : available >= 540
            ? 3
            : available >= 260
            ? 2
            : 1;
        return Column(
          children: [
            for (var start = 0; start < metrics.length; start += columns) ...[
              if (start > 0) const SizedBox(height: 12),
              IntrinsicHeight(
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    for (var i = start; i < start + columns; i++) ...[
                      if (i > start) const SizedBox(width: 12),
                      Expanded(
                        child: i < metrics.length
                            ? _card(context, metrics[i])
                            : const SizedBox.shrink(),
                      ),
                    ],
                  ],
                ),
              ),
            ],
          ],
        );
      },
    );
  }

  Widget _card(BuildContext context, OverviewMetric metric) {
    final theme = Theme.of(context);
    return GlassPanel(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 13),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Row(
            children: [
              Expanded(
                child: Align(
                  alignment: Alignment.centerLeft,
                  child: FittedBox(
                    fit: BoxFit.scaleDown,
                    child: Text(
                      _number.format(metric.value),
                      style: theme.textTheme.headlineSmall?.copyWith(
                        fontWeight: FontWeight.w900,
                        height: 1.1,
                      ),
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 4),
              Container(
                padding: const EdgeInsets.all(7),
                decoration: BoxDecoration(
                  color: metric.tone.withValues(alpha: .12),
                  borderRadius: BorderRadius.circular(11),
                ),
                child: Icon(metric.icon, color: metric.tone, size: 20),
              ),
            ],
          ),
          const SizedBox(height: 6),
          Text(
            metric.label,
            style: theme.textTheme.bodyMedium?.copyWith(
              fontSize: 13,
              fontWeight: FontWeight.w600,
            ),
          ),
        ],
      ),
    );
  }
}
