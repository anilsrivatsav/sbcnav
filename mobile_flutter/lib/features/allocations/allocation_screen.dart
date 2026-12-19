import 'package:file_selector/file_selector.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../../shared/widgets.dart';
import 'editor.dart';
import 'feedback.dart';
import 'imports.dart';
import 'register.dart';

void openAllocations(BuildContext context) => Navigator.of(
  context,
).push(MaterialPageRoute<void>(builder: (_) => const AllocationScreen()));

class AllocationLink extends StatelessWidget {
  const AllocationLink({super.key});
  @override
  Widget build(BuildContext context) => GlassPanel(
    onTap: () => openAllocations(context),
    semanticLabel: 'Work Allocation and Feedback',
    padding: const EdgeInsets.all(14),
    child: Row(
      children: [
        Container(
          padding: const EdgeInsets.all(10),
          decoration: BoxDecoration(
            color: Theme.of(context).colorScheme.primary.withValues(alpha: .09),
            borderRadius: BorderRadius.circular(14),
          ),
          child: Icon(
            Icons.assignment_ind_outlined,
            size: 24,
            color: Theme.of(context).colorScheme.primary,
          ),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'Work Allocation',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const Text(
                'Team register, feedback and TDC',
                style: TextStyle(fontSize: 12),
              ),
            ],
          ),
        ),
        const Icon(Icons.chevron_right_rounded),
      ],
    ),
  );
}

enum _Action {
  add('New work', Icons.add),
  importFile('Import Excel or CSV', Icons.upload_file_outlined),
  trash('Trash', Icons.delete_outline),
  details('Details', Icons.history),
  edit('Edit work', Icons.edit_outlined),
  delete('Delete', Icons.delete_outline);

  const _Action(this.title, this.icon);
  final String title;
  final IconData icon;
}

class _Actions extends StatelessWidget {
  const _Actions(this.actions, this.onSelected);
  final List<_Action> actions;
  final ValueChanged<_Action> onSelected;
  @override
  Widget build(BuildContext context) => PopupMenuButton<_Action>(
    tooltip: actions.contains(_Action.add)
        ? 'Register actions'
        : 'Work actions',
    onSelected: onSelected,
    itemBuilder: (_) => [
      for (final a in actions)
        PopupMenuItem(
          value: a,
          child: Row(
            children: [
              Icon(a.icon, size: 19),
              const SizedBox(width: 10),
              Expanded(child: Text(a.title)),
              const Icon(Icons.lock_outline, size: 15),
            ],
          ),
        ),
    ],
  );
}

class AllocationScreen extends StatefulWidget {
  const AllocationScreen({super.key, this.api});
  final AllocationApi? api;
  @override
  State<AllocationScreen> createState() => _AllocationScreenState();
}

class _AllocationScreenState extends State<AllocationScreen> {
  late final api = widget.api ?? AllocationApi();
  List<Allocation>? rows;
  String? error, subject, officer, measure;
  bool busy = false, showList = false, byOfficer = false;
  final search = TextEditingController();
  final scroll = ScrollController();

  @override
  void initState() {
    super.initState();
    reload();
  }

  @override
  void dispose() {
    if (widget.api == null) api.close();
    search.dispose();
    scroll.dispose();
    super.dispose();
  }

  Future<void> reload() async {
    if (busy) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      final result = await api.load();
      if (!mounted) return;
      setState(() {
        rows = result;
        if (!result.any((w) => w.subject == subject)) subject = null;
        if (!result.any((w) => w.officer == officer)) officer = null;
      });
    } catch (e) {
      if (mounted) setState(() => error = e.toString());
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  void view({bool list = true, String? group, String? owner, String? metric}) {
    if (scroll.hasClients) scroll.jumpTo(0);
    setState(() {
      search.clear();
      subject = group;
      officer = owner;
      measure = metric;
      showList = list;
    });
  }

  Future<bool> confirm(String title, String text, String action) async =>
      await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          backgroundColor: Theme.of(context).colorScheme.surface,
          title: Text(title),
          content: SingleChildScrollView(child: Text(text)),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context),
              child: const Text('Cancel'),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(context, true),
              child: Text(action),
            ),
          ],
        ),
      ) ??
      false;

  Future<bool> importFile(String password) async {
    const type = XTypeGroup(
      label: 'Work register',
      extensions: ['xlsx', 'csv'],
      mimeTypes: [
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'text/csv',
        'text/comma-separated-values',
      ],
    );
    final file = await openFile(acceptedTypeGroups: const [type]);
    if (file == null) return false;
    if (await file.length() > 5000000) {
      throw const RegisterError('Choose a file under 5 MB.');
    }
    final batch = await compute(decodeRegister, (
      file.name,
      await file.readAsBytes(),
    ));
    final preview = batch
        .take(4)
        .map((r) => "${r['owner']} · ${r['task']}")
        .join('\n\n');
    if (!mounted ||
        !await confirm(
          'Import ${batch.length} works?',
          '${file.name}\n\n$preview${batch.length > 4 ? "\n\n…" : ""}',
          'Import',
        )) {
      return false;
    }
    await api.create(batch, password);
    return true;
  }

  Future<bool> openTrash(String password) async {
    final deleted = await api.load(trashPassword: password);
    if (!mounted) return false;
    final selected = await showModalBottomSheet<Allocation>(
      backgroundColor: Theme.of(context).colorScheme.surface,
      context: context,
      showDragHandle: true,
      builder: (context) => ListView(
        shrinkWrap: true,
        children: [
          ListTile(
            title: Text(
              'Trash (${deleted.length})',
              style: Theme.of(context).textTheme.titleLarge,
            ),
          ),
          if (deleted.isEmpty) const ListTile(title: Text('No deleted works')),
          for (final w in deleted)
            ListTile(
              title: Text(w.description),
              subtitle: Text(w.subject),
              trailing: TextButton(
                onPressed: () => Navigator.pop(context, w),
                child: const Text('Restore'),
              ),
            ),
        ],
      ),
    );
    if (selected == null ||
        !mounted ||
        !await confirm('Restore work?', selected.description, 'Restore')) {
      return false;
    }
    await api.restore(selected, password);
    return true;
  }

  Future<void> edit(Allocation? work, {String? password}) async {
    final saved = await Navigator.of(context).push<bool>(
      MaterialPageRoute(
        builder: (_) => WorkEditor(api: api, work: work, password: password),
      ),
    );
    if (saved == true && mounted) {
      if (work == null) view();
      await reload();
    }
  }

  Future<void> manage(_Action action, [Allocation? work]) async {
    if (busy) return;
    final password = await showDialog<String>(
      context: context,
      builder: (_) => PasswordDialog(api),
    );
    if (password == null || !mounted) return;
    if (action == _Action.add || action == _Action.edit) {
      return edit(work, password: password);
    }
    bool changed = false;
    setState(() => busy = true);
    try {
      switch (action) {
        case _Action.details:
          final current = await api.details(work!, password);
          if (mounted) {
            await Navigator.of(context).push(
              MaterialPageRoute<void>(builder: (_) => WorkDetails(current)),
            );
          }
        case _Action.delete:
          if (await confirm(
            'Move work to Trash?',
            work!.description,
            'Delete',
          )) {
            await api.remove(work, password);
            changed = true;
          }
        case _Action.trash:
          changed = await openTrash(password);
        case _Action.importFile:
          changed = await importFile(password);
        default:
          break;
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              e is RegisterError
                  ? e.message
                  : 'Unable to complete the action. Please try again.',
            ),
          ),
        );
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
    if (changed && mounted) {
      if (action != _Action.delete) view();
      await reload();
    }
  }

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: !showList,
    onPopInvokedWithResult: (didPop, _) {
      if (!didPop) view(list: false);
    },
    child: Scaffold(
      backgroundColor: Theme.of(context).colorScheme.surface,
      appBar: AppBar(
        title: Text(showList ? 'All works' : 'Work Allocation'),
        leading: showList
            ? BackButton(onPressed: () => view(list: false))
            : null,
        actions: [
          IconButton(
            tooltip: 'Refresh register',
            onPressed: busy ? null : reload,
            icon: const Icon(Icons.refresh),
          ),
          _Actions(const [
            _Action.add,
            _Action.importFile,
            _Action.trash,
          ], manage),
        ],
      ),
      body: RailBackground(
        child: SafeArea(
          child: Column(
            children: [
              if (busy) const LinearProgressIndicator(),
              if (error != null)
                Padding(
                  padding: const EdgeInsets.all(16),
                  child: Column(
                    children: [
                      Text(error!),
                      TextButton(
                        onPressed: reload,
                        child: const Text('Try again'),
                      ),
                    ],
                  ),
                ),
              if (rows != null)
                Expanded(
                  child: RefreshIndicator(
                    onRefresh: reload,
                    child: showList ? works(rows!) : summary(rows!),
                  ),
                ),
            ],
          ),
        ),
      ),
    ),
  );

  Widget summary(List<Allocation> data) {
    final theme = Theme.of(context);
    final groups = grouped(data, byOfficer: byOfficer).entries.toList()
      ..sort((a, b) {
        final diff = b.value.length.compareTo(a.value.length);
        return diff == 0 ? a.key.compareTo(b.key) : diff;
      });
    return ListView(
      controller: scroll,
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 32),
      children: [
        GlassPanel(
          onTap: () => view(),
          child: Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'SBC DIVISION  /  TEAM REGISTER',
                      style: theme.textTheme.labelSmall?.copyWith(
                        letterSpacing: 1.1,
                      ),
                    ),
                    const SizedBox(height: 8),
                    Text('All works', style: theme.textTheme.titleLarge),
                  ],
                ),
              ),
              Text(
                '${data.length}',
                style: theme.textTheme.headlineLarge?.copyWith(
                  color: theme.colorScheme.primary,
                  fontWeight: FontWeight.w800,
                ),
              ),
              const Icon(Icons.chevron_right),
            ],
          ),
        ),
        const SizedBox(height: 12),
        Wrap(
          spacing: 6,
          runSpacing: 4,
          children: [
            for (final m in measures.entries)
              ActionChip(
                label: Text('${m.key}  ${data.where(m.value).length}'),
                onPressed: () => view(metric: m.key),
              ),
          ],
        ),
        const SizedBox(height: 18),
        SegmentedButton<bool>(
          showSelectedIcon: false,
          segments: [
            ButtonSegment(
              value: false,
              label: Text('Subject (${grouped(data).length})'),
            ),
            ButtonSegment(
              value: true,
              label: Text('Officer (${grouped(data, byOfficer: true).length})'),
            ),
          ],
          selected: {byOfficer},
          onSelectionChanged: (s) => setState(() => byOfficer = s.first),
        ),
        const SizedBox(height: 12),
        GlassPanel(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
          child: Material(
            type: MaterialType.transparency,
            child: Column(
              children: [
                for (final group in groups) ...[
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text(group.key, style: theme.textTheme.titleSmall),
                    subtitle: Text(
                      '${group.value.where((a) => a.notes.isNotEmpty).length} with feedback',
                    ),
                    trailing: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        BadgeLabel('${group.value.length}'),
                        const Icon(Icons.chevron_right, size: 19),
                      ],
                    ),
                    onTap: () => byOfficer
                        ? view(owner: group.key)
                        : view(group: group.key),
                  ),
                  if (group != groups.last) const Divider(height: 1),
                ],
                if (data.isEmpty) const ListTile(title: Text('No works yet')),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Widget filter(
    String label,
    String? current,
    Iterable<String> values,
    ValueChanged<String?> update,
  ) {
    return DropdownButtonFormField<String>(
      key: ValueKey('$label-$current'),
      initialValue: current ?? '',
      isExpanded: true,
      decoration: InputDecoration(labelText: label, isDense: true),
      items: [
        const DropdownMenuItem(value: '', child: Text('All')),
        for (final option in values)
          DropdownMenuItem(
            value: option,
            child: Text(option, overflow: TextOverflow.ellipsis),
          ),
      ],
      onChanged: (s) => setState(() => update(s == '' ? null : s)),
    );
  }

  Widget works(List<Allocation> data) {
    final matches = data
        .where(
          (w) =>
              (subject == null || subject == w.subject) &&
              (officer == null || officer == w.officer) &&
              (measure == null || measures[measure]!(w)) &&
              (search.text.isEmpty || w.matches(search.text)),
        )
        .toList();
    final entries = <Object>[
      for (final group in grouped(matches).entries) ...[group, ...group.value],
    ];
    return ListView.builder(
      controller: scroll,
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 30),
      itemCount: entries.length + 1,
      itemBuilder: (context, index) {
        if (index == 0) {
          return Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              TextField(
                controller: search,
                onChanged: (_) => setState(() {}),
                decoration: const InputDecoration(
                  hintText: 'Search works or feedback',
                  prefixIcon: Icon(Icons.search),
                ),
              ),
              const SizedBox(height: 14),
              filter(
                'Subject',
                subject,
                grouped(data).keys.toList()..sort(),
                (v) => subject = v,
              ),
              const SizedBox(height: 14),
              Row(
                children: [
                  Expanded(
                    child: filter(
                      'Officer',
                      officer,
                      grouped(data, byOfficer: true).keys.toList()..sort(),
                      (v) => officer = v,
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: filter(
                      'Progress',
                      measure,
                      measures.keys,
                      (v) => measure = v,
                    ),
                  ),
                ],
              ),
              Row(
                children: [
                  Expanded(
                    child: Text('${matches.length} of ${data.length} works'),
                  ),
                  TextButton(
                    onPressed: () => view(),
                    child: const Text('Clear filters'),
                  ),
                ],
              ),
              if (matches.isEmpty) const Text('No matching works'),
            ],
          );
        }
        final item = entries[index - 1];
        if (item is MapEntry<String, List<Allocation>>) {
          return Padding(
            padding: const EdgeInsets.symmetric(vertical: 10),
            child: Row(
              children: [
                Expanded(
                  child: Text(
                    item.key,
                    style: Theme.of(context).textTheme.titleMedium,
                  ),
                ),
                BadgeLabel('${item.value.length}'),
              ],
            ),
          );
        }
        final work = item as Allocation;
        return Padding(
          key: ValueKey(work.path),
          padding: const EdgeInsets.only(bottom: 10),
          child: GlassPanel(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                if (work.serial.isNotEmpty || work.status != 'Assigned')
                  Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: Wrap(
                      spacing: 6,
                      runSpacing: 5,
                      children: [
                        if (work.serial.isNotEmpty)
                          BadgeLabel('#${work.serial}'),
                        if (work.status != 'Assigned')
                          BadgeLabel(work.status, highlight: true),
                      ],
                    ),
                  ),
                Text(
                  work.description,
                  style: const TextStyle(
                    fontWeight: FontWeight.w600,
                    height: 1.45,
                    fontSize: 15,
                  ),
                ),
                FeedbackNotes(
                  notes: work.notes,
                  due: work.due,
                  targets: work.targets,
                ),
                const SizedBox(height: 8),
                const Divider(height: 1),
                Row(
                  children: [
                    TextButton.icon(
                      icon: const Icon(Icons.add_comment_outlined, size: 18),
                      label: const Text('Feedback'),
                      onPressed: busy ? null : () => edit(work),
                    ),
                    const Spacer(),
                    _Actions(const [
                      _Action.details,
                      _Action.edit,
                      _Action.delete,
                    ], (action) => manage(action, work)),
                  ],
                ),
              ],
            ),
          ),
        );
      },
    );
  }
}
