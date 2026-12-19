import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';

import '../../data/remote/mobile_api.dart';
import '../../shared/widgets.dart';

/// Shows the complete record, retaining the saved record when offline.
class ContractDetailScreen extends ConsumerStatefulWidget {
  const ContractDetailScreen({
    required this.record,
    required this.isPublicity,
    super.key,
  });

  final Map<dynamic, dynamic> record;
  final bool isPublicity;

  @override
  ConsumerState<ContractDetailScreen> createState() =>
      _ContractDetailScreenState();
}

class _ContractDetailScreenState extends ConsumerState<ContractDetailScreen> {
  late Map<dynamic, dynamic> _record;
  bool _loading = false;
  bool _failed = false;

  @override
  void initState() {
    super.initState();
    _record = widget.record;
    if (widget.isPublicity) _refresh();
  }

  Future<void> _refresh() async {
    final id = int.tryParse('${widget.record['contract_id']}');
    if (id == null) return;
    setState(() {
      _loading = true;
      _failed = false;
    });
    try {
      final detail = await ref.read(mobileApiProvider).contractDetail(id);
      if (mounted) setState(() => _record = detail);
    } catch (_) {
      if (mounted) setState(() => _failed = true);
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final publicity = widget.isPublicity;
    final title = publicity
        ? _record['contract_name'] ?? 'Publicity contract'
        : _record['unit_no'] ?? 'Catering contract';
    final status = _record[publicity ? 'status' : 'unit_status'];
    return Scaffold(
      backgroundColor: Theme.of(context).colorScheme.surface,
      appBar: AppBar(
        title: const Text('Contract details'),
        actions: [
          if (publicity && _record['contract_id'] != null)
            IconButton(
              tooltip: 'Refresh details',
              onPressed: _loading ? null : _refresh,
              icon: const Icon(Icons.refresh_rounded),
            ),
        ],
      ),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.fromLTRB(18, 16, 18, 32),
          children: [
            Text(
              '$title',
              style: Theme.of(
                context,
              ).textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w800),
            ),
            const SizedBox(height: 8),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                Chip(label: Text(publicity ? 'Publicity' : 'Catering')),
                if (status != null) Chip(label: Text(_label('$status'))),
              ],
            ),
            if (_loading) ...[
              const SizedBox(height: 8),
              const LinearProgressIndicator(),
              const Text('Updating contract details…'),
            ],
            if (_failed)
              GlassPanel(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      'Latest details could not be loaded. Showing the saved record; payments may be out of date.',
                    ),
                    TextButton.icon(
                      onPressed: _refresh,
                      icon: const Icon(Icons.refresh_rounded),
                      label: const Text('Retry'),
                    ),
                  ],
                ),
              ),
            const SizedBox(height: 16),
            ..._sections(),
          ],
        ),
      ),
    );
  }

  List<Widget> _sections() {
    final used = <String>{};
    Map<dynamic, dynamic> take(List<String> keys) {
      used.addAll(keys);
      return {
        for (final key in keys)
          if (_record.containsKey(key)) key: _record[key],
      };
    }

    final sections = <Widget>[];
    void add(String title, Map<dynamic, dynamic> values) {
      sections.add(_DetailSection(title: title, values: values));
    }

    if (widget.isPublicity) {
      add(
        'Contract overview',
        take([
          'contract_number',
          'contract_name',
          'status',
          'contract_family',
          'policy_code',
          'category',
          'award_method',
          'contract_id',
        ]),
      );
      for (final entry in {
        'contractor': 'Contractor',
        'period': 'Contract period',
        'financials': 'Financials',
        'payment_summary': 'Payment summary',
      }.entries) {
        used.add(entry.key);
        add(entry.value, _map(_record[entry.key]));
      }
      for (final entry in {
        'assets': 'Assets and locations',
        'payment_schedule': 'Payment schedule',
        'payments': 'Recorded payments',
      }.entries) {
        used.add(entry.key);
        sections.add(
          _RecordList(
            title: entry.value,
            records: _record[entry.key] is List
                ? _record[entry.key] as List
                : const [],
          ),
        );
      }
    } else {
      add(
        'Unit and location',
        take([
          'unit_no',
          'type_of_unit',
          'unit_status',
          'station_code',
          'station_category',
          'old_category',
          'pf_no',
          'pegged_location',
        ]),
      );
      add(
        'Licensee and allotment',
        take(['licensee_name', 'reservation_category', 'allotment_type']),
      );
      add(
        'Contract period and fees',
        take(['contract_from', 'contract_to', 'paid_upto', 'license_fee']),
      );
      add('Remarks', take(['remarks']));
    }
    final source = take([
      'source',
      'source_row',
      'sl_no',
      'created_at',
      'updated_at',
    ]);
    final other = {
      for (final entry in _record.entries)
        if (!used.contains(entry.key)) entry.key: entry.value,
    };
    if (other.isNotEmpty) add('Additional details', other);
    if (source.isNotEmpty) {
      sections.add(
        Padding(
          padding: const EdgeInsets.only(bottom: 12),
          child: GlassPanel(
            padding: EdgeInsets.zero,
            child: ExpansionTile(
              title: const Text('Record information'),
              childrenPadding: const EdgeInsets.all(16),
              children: [_Fields(values: source)],
            ),
          ),
        ),
      );
    }
    return sections;
  }
}

class _DetailSection extends StatelessWidget {
  const _DetailSection({required this.title, required this.values});
  final String title;
  final Map<dynamic, dynamic> values;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(bottom: 12),
    child: GlassPanel(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            title,
            style: Theme.of(
              context,
            ).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800),
          ),
          const Divider(height: 24),
          _Fields(values: values),
        ],
      ),
    ),
  );
}

class _RecordList extends StatelessWidget {
  const _RecordList({required this.title, required this.records});
  final String title;
  final List<dynamic> records;

  @override
  Widget build(BuildContext context) => _DetailSection(
    title: '$title (${records.length})',
    values: {
      if (records.isEmpty) 'records': 'None recorded',
      for (var i = 0; i < records.length; i++) 'entry_${i + 1}': records[i],
    },
  );
}

class _Fields extends StatelessWidget {
  const _Fields({required this.values});
  final Map<dynamic, dynamic> values;

  @override
  Widget build(BuildContext context) {
    if (values.isEmpty) return const Text('Not recorded');
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final entry in values.entries)
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  _label('${entry.key}'),
                  style: Theme.of(context).textTheme.labelMedium?.copyWith(
                    color: Theme.of(context).colorScheme.onSurfaceVariant,
                  ),
                ),
                const SizedBox(height: 4),
                if (entry.value is Map)
                  Padding(
                    padding: const EdgeInsets.only(left: 12, top: 4),
                    child: _Fields(values: entry.value as Map),
                  )
                else if (entry.value is List)
                  _Fields(
                    values: {
                      for (var i = 0; i < (entry.value as List).length; i++)
                        'entry_${i + 1}': (entry.value as List)[i],
                    },
                  )
                else
                  SelectableText(
                    _value('${entry.key}', entry.value),
                    style: Theme.of(context).textTheme.bodyMedium,
                  ),
              ],
            ),
          ),
      ],
    );
  }
}

Map<dynamic, dynamic> _map(dynamic value) => value is Map ? value : const {};

String _label(String key) {
  const labels = {
    'loa_date': 'Letter of acceptance date',
    'pf_no': 'Platform number',
    'paid_upto': 'Paid up to',
    'sl_no': 'Serial number',
    'legal_name': 'Legal name',
    'start': 'Start date',
    'end': 'End date',
    'scheduled': 'Scheduled installments',
    'recorded': 'Recorded payments',
    'pending': 'Pending payments',
    'raw_asset_value': 'Original asset name',
  };
  return labels[key] ??
      key
          .replaceAll('_', ' ')
          .split(' ')
          .map(
            (word) => word.isEmpty
                ? word
                : '${word[0].toUpperCase()}${word.substring(1)}',
          )
          .join(' ');
}

String _value(String key, dynamic value) {
  if (value == null || '$value'.trim().isEmpty) return 'Not recorded';
  final text = '$value';
  if (key.contains('amount') ||
      key.endsWith('_fee') ||
      key == 'total_contract_value') {
    final amount = num.tryParse(
      text.replaceAll(',', '').replaceAll('₹', '').trim(),
    );
    if (amount != null) {
      return NumberFormat.currency(
        locale: 'en_IN',
        symbol: '₹',
        decimalDigits: 2,
      ).format(amount);
    }
  }
  if (RegExp(r'^\d{4}-\d{2}-\d{2}(?:T.*)?$').hasMatch(text)) {
    final date = DateTime.tryParse(text);
    if (date != null) return DateFormat('dd MMM yyyy').format(date);
  }
  return text;
}
