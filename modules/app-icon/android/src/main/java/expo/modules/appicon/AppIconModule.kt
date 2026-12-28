package expo.modules.appicon

import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * The launcher icon. Each choice is an activity-alias of the main activity
 * (written by plugins/withAppIcons), and exactly one of them is enabled.
 */
class AppIconModule : Module() {
  private val context: Context
    get() = requireNotNull(appContext.reactContext)

  private fun alias(name: String) = ComponentName(context.packageName, "${context.packageName}.Icon$name")

  override fun definition() = ModuleDefinition {
    Name("AppIcon")

    /** The one in force, out of `names`; the first is what the APK ships with. */
    Function("current") { names: List<String> ->
      names.firstOrNull {
        context.packageManager.getComponentEnabledSetting(alias(it)) == PackageManager.COMPONENT_ENABLED_STATE_ENABLED
      } ?: names.first()
    }

    Function("set") { name: String, names: List<String> ->
      val manager = context.packageManager
      // The new one first: with none enabled the app would have no icon at all.
      manager.setComponentEnabledSetting(
        alias(name), PackageManager.COMPONENT_ENABLED_STATE_ENABLED, PackageManager.DONT_KILL_APP
      )
      names.filter { it != name }.forEach {
        manager.setComponentEnabledSetting(
          alias(it), PackageManager.COMPONENT_ENABLED_STATE_DISABLED, PackageManager.DONT_KILL_APP
        )
      }
    }
  }
}
