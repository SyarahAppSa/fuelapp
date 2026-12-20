import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';

import '../api.dart';
import '../fill/outbox.dart' show DeviceStore, isNetworkError, newClientId;

/// One trip action that writes to the server: gate times, recipient confirmation, direct fueling, stage hand-over and its confirmation,
/// and the photos that go with them. Kept on the phone until the server answers, like «تقرير التعبئة».
class OpsJob {
  OpsJob({required this.kind, required this.tripId, required this.method, required this.path, this.body, this.label = '', this.meta = const {}, String? id, DateTime? at, this.tried = false})
      : id = id ?? newClientId(),
        at = at ?? DateTime.now();
  /// station-arrival | site-departure | recipient | equipment | stage-handover | handover-ack | photo
  final String kind;
  final String tripId, method, path, label, id;
  final Map<String, dynamic>? body;
  /// stop seq, stage / hand-over id, photo fields (ownerType, ownerId, kind)
  final Map<String, dynamic> meta;
  final DateTime at;
  /// Sent at least once without an answer (network lost): a refusal on a later try may mean the first one went through.
  bool tried;

  Map<String, dynamic> toJson() => {'kind': kind, 'tripId': tripId, 'method': method, 'path': path, 'body': body, 'label': label, 'meta': meta, 'id': id, 'at': at.toIso8601String(), 'tried': tried};
  static OpsJob fromJson(Map<String, dynamic> j) => OpsJob(
      kind: j['kind'] as String, tripId: j['tripId'] as String, method: j['method'] as String, path: j['path'] as String, body: (j['body'] as Map?)?.cast<String, dynamic>(),
      label: j['label'] as String? ?? '', meta: ((j['meta'] as Map?) ?? {}).cast<String, dynamic>(), id: j['id'] as String, at: DateTime.parse(j['at'] as String), tried: j['tried'] as bool? ?? false);
}

/// What happened to an action the driver just confirmed.
enum OpsOutcome { sent, queued, refused }

class OpsResult {
  OpsResult(this.outcome, {this.data, this.error});
  final OpsOutcome outcome;
  final Map<String, dynamic>? data;
  final String? error;
}

/// The queue of trip actions. Sends in order, stops at the first network problem and retries (every 20 s and on every new action).
/// The API has no idempotency keys for these calls, so a repeated call that the server refuses is checked against the trip page:
/// if what it asked for is already recorded (the first try went through before the network dropped), it counts as sent.
class OpsOutbox extends ChangeNotifier {
  OpsOutbox._();
  static final OpsOutbox instance = OpsOutbox._();

  final jobs = <OpsJob>[];
  /// Last refusal per trip (Arabic, from the server), shown on the trip screen.
  final errors = <String, String>{};
  final _results = <String, Map<String, dynamic>>{};
  final _refused = <String, String>{};
  bool online = true;
  bool _loaded = false;
  Timer? _timer;
  static bool autoSync = true;

  int get pending => jobs.length;
  List<OpsJob> pendingFor(String tripId) => jobs.where((j) => j.tripId == tripId).toList();

  Future<void> load() async {
    if (_loaded) return;
    _loaded = true;
    final raw = await DeviceStore.read('ops_state.json');
    if (raw != null) {
      try {
        final j = jsonDecode(utf8.decode(raw)) as Map<String, dynamic>;
        jobs.addAll((j['jobs'] as List? ?? []).map((x) => OpsJob.fromJson((x as Map).cast<String, dynamic>())));
        errors.addAll(((j['errors'] as Map?) ?? {}).cast<String, String>());
      } catch (_) {/* damaged file: start clean */}
    }
    if (autoSync) _timer ??= Timer.periodic(const Duration(seconds: 20), (_) { if (jobs.isNotEmpty) sync(); });
  }

  Future<void> _save() async {
    notifyListeners();
    final j = {'jobs': jobs.map((x) => x.toJson()).toList(), 'errors': errors};
    await DeviceStore.write('ops_state.json', Uint8List.fromList(utf8.encode(jsonEncode(j))));
  }

  Future<void> clear() async {
    for (final j in jobs.where((j) => j.kind == 'photo')) {
      await DeviceStore.delete('ops-${j.id}.jpg');
    }
    jobs.clear();
    errors.clear();
    await DeviceStore.delete('ops_state.json');
    notifyListeners();
  }

  Future<void> dismissError(String tripId) async {
    errors.remove(tripId);
    await _save();
  }

  /// A photo for an operation, kept on the phone until it is uploaded (in order with the action it belongs to).
  Future<void> addPhoto(String tripId, Uint8List bytes, {required String ownerType, required String ownerId, required String kind, required String label, DateTime? capturedAt}) async {
    final job = OpsJob(kind: 'photo', tripId: tripId, method: 'UPLOAD', path: '/api/attachments', label: label,
        meta: {'ownerType': ownerType, 'ownerId': ownerId, 'kind': kind, 'capturedAt': (capturedAt ?? DateTime.now()).toUtc().toIso8601String()});
    await DeviceStore.write('ops-${job.id}.jpg', bytes);
    jobs.add(job);
    await _save();
  }

  /// Queues an action and tries to send it now. Returns whether it reached the server, waits on the phone, or was refused (with the reason).
  Future<OpsResult> submit(OpsJob job) async {
    errors.remove(job.tripId);
    jobs.add(job);
    await _save();
    await sync();
    if (_refused.containsKey(job.id)) return OpsResult(OpsOutcome.refused, error: _refused.remove(job.id));
    if (jobs.any((j) => j.id == job.id)) return OpsResult(OpsOutcome.queued);
    return OpsResult(OpsOutcome.sent, data: _results.remove(job.id));
  }

  Future<void>? _running;
  Future<void> sync() async {
    if (_running != null) {
      await _running;
      if (jobs.isEmpty || !online) return;
    }
    await (_running ??= _sync().whenComplete(() => _running = null));
  }

  Future<void> _sync() async {
    try {
      while (jobs.isNotEmpty) {
        final j = jobs.first;
        try {
          final res = await _run(j);
          if (res is Map) _results[j.id] = res.cast<String, dynamic>();
          online = true;
        } catch (e) {
          if (isNetworkError(e)) {
            online = false;
            j.tried = true;
            break;
          }
          online = true;
          if (!await _alreadyDone(j, e as ApiException)) {
            _refused[j.id] = e.message;
            errors[j.tripId] = '${j.label.isEmpty ? '' : '«${j.label}»: '}${e.message}';
            // photos queued for a refused action stay: they are evidence on the trip either way
          }
        }
        jobs.remove(j);
        if (j.kind == 'photo') await DeviceStore.delete('ops-${j.id}.jpg');
        await _save();
      }
    } finally {
      await _save();
    }
  }

  Future<dynamic> _run(OpsJob j) async {
    final api = Api.instance;
    switch (j.method) {
      case 'POST':
        return api.post(j.path, j.body);
      case 'PUT':
        return api.put(j.path, j.body);
      case 'UPLOAD':
        final bytes = await DeviceStore.read('ops-${j.id}.jpg');
        if (bytes == null) return null;
        return api.uploadBytes(bytes, ownerType: j.meta['ownerType'] as String, ownerId: j.meta['ownerId'] as String, kind: j.meta['kind'] as String,
            capturedAt: DateTime.parse(j.meta['capturedAt'] as String));
    }
    throw ApiException(400, 'إجراء غير معروف.');
  }

  /// A refusal of a call that may have gone through already (sent before the network dropped): look at the trip before showing an error.
  Future<bool> _alreadyDone(OpsJob j, ApiException e) async {
    if (!j.tried) return false;
    // the hand-over moved the trip to the next stage's driver: this phone can no longer read it, which is what a recorded hand-over does
    if (j.kind == 'stage-handover' && e.status == 403) return true;
    try {
      final d = (await Api.instance.get('/api/trips/${j.tripId}/detail') as Map).cast<String, dynamic>();
      final stops = ((d['stops'] as List?) ?? []).cast<Map>();
      final stop = stops.where((s) => s['seq'] == j.meta['seq']).firstOrNull;
      switch (j.kind) {
        case 'station-arrival':
          return ((d['gates'] as List?) ?? []).cast<Map>().any((g) => g['key'] == 'loading' && g['arrived'] != null);
        case 'site-departure':
          return stop?['departedAt'] != null;
        case 'recipient':
          return stop?['recipient'] != null;
        case 'stage-handover':
          return ((d['handovers'] as List?) ?? []).cast<Map>().any((h) => h['toStageId'] == j.meta['stageId']);
        case 'handover-ack':
          return ((d['handovers'] as List?) ?? []).cast<Map>().any((h) => h['id'] == j.meta['handoverId'] && h['ack'] != 'Pending');
      }
    } catch (_) {}
    return false;
  }
}

/// The message shown after an action: sent, kept on the phone, or the server's refusal as is.
String outcomeText(OpsResult r, {required String sent}) => switch (r.outcome) {
      OpsOutcome.sent => sent,
      OpsOutcome.queued => 'لا يوجد اتصال: حُفظ على الجهاز وسيُرسل تلقائيًا عند عودة الشبكة.',
      OpsOutcome.refused => r.error ?? 'تعذر تنفيذ الطلب.',
    };
