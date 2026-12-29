// RESONUS_EVAL script for windows.ps1: announces a song to the system's media
// controls as playing and prints every command that comes back.
window.addEventListener('load', function () {
  setTimeout(function () {
    var I = window.__TAURI_INTERNALS__;
    var log = function (m) { I.invoke('debug_log', { msg: m }); };
    var state = 'playing';
    var send = function () { I.invoke('mpris_set_playback', { state: state, positionSec: 1 }); };
    var cb = I.transformCallback(function (e) {
      var cmd = e.payload.cmd;
      log('media command ' + cmd);
      // What the player would do, so that the next key finds the right state.
      if (cmd === 'pause' || (cmd === 'toggle' && state === 'playing')) state = 'paused';
      else if (cmd === 'play' || cmd === 'toggle') state = 'playing';
      send();
    });
    I.invoke('plugin:event|listen', { event: 'media-command', target: { kind: 'Any' }, handler: cb })
      .then(function () {
        return I.invoke('mpris_set_metadata', { title: 'Key Test', artist: 'CI', album: '', coverUrl: '', durationMs: 60000 });
      })
      .then(function () { send(); log('media test ready'); });
  }, 5000);
});
