import 'package:flutter/material.dart';
import 'register.dart';

class BadgeLabel extends StatelessWidget {
  const BadgeLabel(this.text, {super.key, this.icon, this.highlight = false});
  final String text;
  final IconData? icon;
  final bool highlight;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    final color = highlight ? colors.tertiary : colors.primary;
    return DecoratedBox(
      decoration: BoxDecoration(
        color: color.withValues(alpha: .09),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 5),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (icon != null) ...[
              Icon(icon, size: 14, color: color),
              const SizedBox(width: 5),
            ],
            Flexible(
              child: Text(
                text,
                softWrap: false,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w700,
                  color: color,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class FeedbackNotes extends StatefulWidget {
  const FeedbackNotes({
    super.key,
    required this.notes,
    this.due,
    this.targets = const [],
  });
  final List<Json> notes;
  final String? due;
  final List<String> targets;
  @override
  State<FeedbackNotes> createState() => _FeedbackNotesState();
}

class _FeedbackNotesState extends State<FeedbackNotes> {
  bool previous = false;
  @override
  Widget build(BuildContext context) {
    final notes = widget.notes;
    final targets = widget.due == null
        ? widget.targets
        : [dateLabel(widget.due!)];
    if (notes.isEmpty && targets.isEmpty) return const SizedBox.shrink();
    final days = <String, List<Json>>{};
    if (previous) {
      for (final item in notes.skip(1)) {
        (days[dateLabel(item['at'])] ??= []).add(item);
      }
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const SizedBox(height: 12),
        Wrap(
          spacing: 6,
          runSpacing: 6,
          children: [
            if (notes.isNotEmpty) ...[
              const BadgeLabel(
                'Feedback',
                icon: Icons.chat_bubble_outline_rounded,
              ),
              BadgeLabel(
                dateLabel(notes.first['at']),
                icon: Icons.calendar_today_outlined,
              ),
            ],
            for (final label in targets)
              BadgeLabel(
                'TDC  $label',
                highlight: true,
                icon: Icons.flag_outlined,
              ),
          ],
        ),
        if (notes.isNotEmpty) _Note(notes.first),
        if (notes.length > 1)
          TextButton.icon(
            onPressed: () => setState(() => previous = !previous),
            icon: Icon(previous ? Icons.expand_less : Icons.history, size: 18),
            label: Text(
              previous
                  ? 'Hide previous feedback'
                  : 'Previous feedback (${notes.length - 1})',
            ),
          ),
        for (final day in days.entries) ...[
          BadgeLabel(day.key, icon: Icons.calendar_today_outlined),
          for (final note in day.value) _Note(note),
          const SizedBox(height: 10),
        ],
      ],
    );
  }
}

class _Note extends StatefulWidget {
  const _Note(this.note);
  final Json note;
  @override
  State<_Note> createState() => _NoteState();
}

class _NoteState extends State<_Note> {
  bool expanded = false;
  @override
  Widget build(BuildContext context) {
    final text = widget.note['feedback'] as String;
    final preview = text
        .split('\n')
        .take(3)
        .join('\n')
        .characters
        .take(180)
        .toString();
    final author = widget.note['author'] as String? ?? '';
    return Padding(
      padding: const EdgeInsets.only(top: 7),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            expanded || preview == text ? text : '$preview…',
            style: const TextStyle(height: 1.45),
          ),
          if (author.isNotEmpty)
            Text(author, style: Theme.of(context).textTheme.labelMedium),
          if (preview != text)
            TextButton(
              onPressed: () => setState(() => expanded = !expanded),
              child: Text(expanded ? 'Show less' : 'Read more'),
            ),
        ],
      ),
    );
  }
}
