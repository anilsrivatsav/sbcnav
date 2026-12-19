import 'package:flutter/material.dart';

import '../../shared/widgets.dart';
import 'feedback.dart';
import 'imports.dart';
import 'register.dart';

class PasswordDialog extends StatefulWidget {
  const PasswordDialog(this.api, {super.key});
  final AllocationApi api;
  @override
  State<PasswordDialog> createState() => _PasswordDialogState();
}

class _PasswordDialogState extends State<PasswordDialog> {
  final controller = TextEditingController();
  bool busy = false;
  String? error;
  @override
  void dispose() {
    controller.dispose();
    super.dispose();
  }

  Future<void> unlock() async {
    final password = controller.text.trim();
    if (busy || password.isEmpty) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      await widget.api.authorize(password);
      if (mounted) Navigator.pop(context, password);
    } catch (e) {
      if (mounted) {
        setState(() {
          busy = false;
          error = e.toString();
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
    backgroundColor: Theme.of(context).colorScheme.surface,
    title: const Text('Unlock action'),
    content: TextField(
      controller: controller,
      autofocus: true,
      obscureText: true,
      enabled: !busy,
      autocorrect: false,
      enableSuggestions: false,
      onSubmitted: (_) => unlock(),
      decoration: InputDecoration(
        labelText: 'Work allocation password',
        errorText: error,
        errorMaxLines: 4,
      ),
    ),
    actions: [
      TextButton(
        onPressed: () => Navigator.pop(context),
        child: const Text('Cancel'),
      ),
      FilledButton(
        onPressed: busy ? null : unlock,
        child: Text(busy ? 'Checking…' : 'Unlock'),
      ),
    ],
  );
}

class WorkEditor extends StatefulWidget {
  const WorkEditor({super.key, required this.api, this.work, this.password})
    : assert(work != null || password != null);
  final AllocationApi api;
  final Allocation? work;
  // A missing password selects the dedicated feedback endpoint.
  final String? password;
  @override
  State<WorkEditor> createState() => _WorkEditorState();
}

class _WorkEditorState extends State<WorkEditor> {
  final form = GlobalKey<FormState>();
  final selections = <String, Key>{};
  late final work = widget.work;
  late final isNote = widget.password == null;
  late String? due = work?.due;
  late String subject = work?.data['category'] ?? '',
      officer = work?.officer ?? '',
      task = work?.description ?? '',
      serial = work?.serial ?? '',
      status = work?.status ?? 'Assigned';
  String feedback = '';
  bool busy = false;
  String? error;
  final now = DateTime.now().toUtc().toIso8601String();

  Future<void> pickDate() async {
    final date = await showDatePicker(
      context: context,
      helpText: 'Select TDC',
      initialDate: DateTime.tryParse(due ?? ''),
      firstDate: DateTime(1900),
      lastDate: DateTime(2200),
    );
    if (mounted && date != null) {
      setState(() => due = date.toIso8601String().split('T').first);
    }
  }

  Future<void> save() async {
    if (busy || !form.currentState!.validate()) return;
    setState(() {
      busy = true;
      error = null;
    });
    try {
      if (isNote) {
        await widget.api.feedback(work!, feedback.trim(), due);
      } else {
        final item = <String, dynamic>{
          'task': task.trim(),
          'owner': officer.trim(),
          'category': subject.trim(),
          'serial': serial.trim(),
          'due': due,
          'status': status,
          'feedback': feedback.trim(),
          if (work != null) ...{
            'assigned': work!.data['assigned'],
            'source_row': work!.data['source_row'],
          },
        };
        if (work == null) {
          await widget.api.create([item], widget.password!);
        } else {
          await widget.api.edit(work!, item, widget.password!);
        }
      }
      if (mounted) Navigator.pop(context, true);
    } catch (e) {
      if (mounted) {
        setState(() {
          error = e.toString();
          busy = false;
        });
      }
    }
  }

  Widget field(
    String label,
    String value,
    int maxLength,
    ValueChanged<String> onChange, {
    bool required = false,
    int lines = 1,
    List<String>? choices,
  }) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 14),
      child: TextFormField(
        initialValue: value,
        maxLength: maxLength,
        minLines: lines,
        maxLines: lines == 1 ? 1 : 8,
        decoration: InputDecoration(
          labelText: label,
          counterText: '',
          suffixIcon: choices == null
              ? null
              : PopupMenuButton<String>(
                  tooltip: 'Select $label',
                  icon: const Icon(Icons.expand_more),
                  onSelected: (s) => setState(() {
                    onChange(s);
                    selections[label] = UniqueKey();
                  }),
                  itemBuilder: (_) => [
                    for (final s in choices)
                      PopupMenuItem(value: s, child: Text(s)),
                  ],
                ),
        ),
        key: selections[label],
        validator: (s) =>
            required && (s ?? '').trim().isEmpty ? 'Enter $label' : null,
        onChanged: onChange,
      ),
    );
  }

  @override
  Widget build(BuildContext context) => PopScope(
    canPop: !busy,
    child: Scaffold(
      backgroundColor: Theme.of(context).colorScheme.surface,
      appBar: AppBar(
        title: Text(
          isNote
              ? 'Feedback'
              : work == null
              ? 'New work'
              : 'Edit work',
        ),
      ),
      body: RailBackground(
        child: SafeArea(
          child: Form(
            key: form,
            child: ListView(
              padding: const EdgeInsets.all(16),
              children: [
                if (isNote)
                  GlassPanel(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          work!.subject,
                          style: Theme.of(context).textTheme.labelLarge,
                        ),
                        const SizedBox(height: 5),
                        Text(
                          task,
                          style: const TextStyle(
                            fontSize: 16,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                        FeedbackNotes(
                          notes: [
                            if (feedback.trim().isNotEmpty)
                              {'at': now, 'feedback': feedback.trim()},
                            ...work!.notes,
                          ],
                          due: due,
                          targets: work!.targets,
                        ),
                      ],
                    ),
                  ),
                if (!isNote) ...[
                  field(
                    'Subject',
                    subject,
                    150,
                    (s) => subject = s,
                    choices: subjectNames,
                  ),
                  field(
                    'Officer',
                    officer,
                    150,
                    (s) => officer = s,
                    required: true,
                    choices: officerNames,
                  ),
                  field('Serial number', serial, 20, (s) => serial = s),
                  field(
                    'Work description',
                    task,
                    2000,
                    (s) => task = s,
                    required: true,
                    lines: 3,
                  ),
                  DropdownButtonFormField<String>(
                    initialValue: status,
                    decoration: const InputDecoration(labelText: 'Status'),
                    items: [
                      for (final s in statuses)
                        DropdownMenuItem(value: s, child: Text(statusLabel(s))),
                    ],
                    onChanged: (s) => status = s ?? status,
                  ),
                ],
                const SizedBox(height: 16),
                field(
                  isNote ? 'Feedback' : 'Feedback (optional)',
                  feedback,
                  4000,
                  (s) => setState(() => feedback = s),
                  required: isNote,
                  lines: 3,
                ),
                Row(
                  children: [
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: pickDate,
                        icon: const Icon(
                          Icons.calendar_today_outlined,
                          size: 18,
                        ),
                        label: Text(
                          due == null ? 'Set TDC' : 'TDC  ${dateLabel(due!)}',
                          softWrap: false,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                    ),
                    if (due != null)
                      IconButton(
                        tooltip: 'Remove TDC',
                        onPressed: () => setState(() => due = null),
                        icon: const Icon(Icons.close),
                      ),
                  ],
                ),
                if (error != null)
                  Padding(
                    padding: const EdgeInsets.only(top: 12),
                    child: Text(
                      error!,
                      style: TextStyle(
                        color: Theme.of(context).colorScheme.error,
                      ),
                    ),
                  ),
                const SizedBox(height: 18),
                FilledButton(
                  onPressed: busy ? null : save,
                  child: Text(
                    busy
                        ? 'Saving…'
                        : isNote
                        ? 'Save feedback'
                        : 'Save work',
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    ),
  );
}

class WorkDetails extends StatelessWidget {
  const WorkDetails(this.work, {super.key});
  final Allocation work;
  @override
  Widget build(BuildContext context) => Scaffold(
    backgroundColor: Theme.of(context).colorScheme.surface,
    appBar: AppBar(title: const Text('Work details')),
    body: RailBackground(
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Text(work.subject, style: Theme.of(context).textTheme.titleLarge),
          const SizedBox(height: 8),
          SelectableText(
            work.description,
            style: Theme.of(context).textTheme.titleMedium,
          ),
          const SizedBox(height: 20),
          Text('History', style: Theme.of(context).textTheme.titleMedium),
          for (final event in work.history)
            Padding(
              padding: const EdgeInsets.only(top: 10),
              child: GlassPanel(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Wrap(
                      spacing: 5,
                      runSpacing: 5,
                      children: [
                        BadgeLabel(dateLabel(event['at'])),
                        BadgeLabel(event['owner']),
                        BadgeLabel(statusLabel(event['status'])),
                        if (event['due'] != null)
                          BadgeLabel(
                            'TDC  ${dateLabel(event['due'])}',
                            highlight: true,
                          ),
                      ],
                    ),
                    const SizedBox(height: 8),
                    if ((event['category'] ?? '') != '')
                      Text(
                        event['category'],
                        style: Theme.of(context).textTheme.labelLarge,
                      ),
                    SelectableText(event['task']),
                    if ((event['feedback'] ?? '') != '') ...[
                      const Divider(),
                      const BadgeLabel('Feedback'),
                      SelectableText(event['feedback']),
                    ],
                  ],
                ),
              ),
            ),
        ],
      ),
    ),
  );
}
