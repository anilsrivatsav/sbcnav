import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:rail_inspect/shared/overview_grid.dart';
import 'package:rail_inspect/shared/widgets.dart';

void main() {
  for (final (width, textScale, columns) in [
    (320.0, 1.0, 2),
    (360.0, 1.0, 2),
    (412.0, 1.0, 2),
    (720.0, 1.0, 3),
    (1200.0, 1.0, 6),
    (320.0, 1.5, 1),
    (412.0, 2.0, 1),
  ]) {
    testWidgets('Dashboard fills $width pixels at $textScale text scale', (
      tester,
    ) async {
      await tester.binding.setSurfaceSize(Size(width, 1200));
      addTearDown(() => tester.binding.setSurfaceSize(null));
      await tester.pumpWidget(
        MaterialApp(
          home: Scaffold(
            body: MediaQuery(
              data: MediaQueryData(textScaler: TextScaler.linear(textScale)),
              child: SingleChildScrollView(
                padding: const EdgeInsets.symmetric(horizontal: 20),
                child: OverviewGrid(
                  metrics: [
                    for (final label in [
                      'Stations',
                      'Amenities',
                      'Catering units',
                      'Running publicity',
                      'Works',
                      'Open works',
                    ])
                      OverviewMetric(label, 6890, Icons.train, Colors.blue),
                  ],
                ),
              ),
            ),
          ),
        ),
      );
      expect(tester.takeException(), isNull);
      expect(find.text('6,890'), findsNWidgets(6));
      final cards = find.byType(GlassPanel);
      expect(cards, findsNWidgets(6));
      final rects = [for (var i = 0; i < 6; i++) tester.getRect(cards.at(i))];
      for (var row = 0; row < 6; row += columns) {
        expect(rects[row].left, closeTo(20, .01));
        expect(rects[row + columns - 1].right, closeTo(width - 20, .01));
        for (var i = row + 1; i < row + columns; i++) {
          expect(rects[i].top, rects[row].top);
          expect(rects[i].bottom, rects[row].bottom);
          expect(rects[i].left - rects[i - 1].right, closeTo(12, .01));
        }
      }
    });
  }
}
