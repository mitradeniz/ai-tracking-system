package com.aitrackingsystem.shared

import kotlinx.cinterop.ExperimentalForeignApi
import platform.Network.nw_endpoint_copy_address_string
import platform.Network.nw_interface_get_name
import platform.Network.nw_path_enumerate_gateways
import platform.Network.nw_path_enumerate_interfaces
import platform.Network.nw_path_get_status
import platform.Network.nw_path_monitor_create
import platform.Network.nw_path_monitor_set_queue
import platform.Network.nw_path_monitor_set_update_handler
import platform.Network.nw_path_monitor_start
import platform.Network.nw_path_status_satisfied
import platform.darwin.dispatch_get_main_queue
import kotlinx.cinterop.toKString
import platform.posix.free

/** Tells which network the phone is on, each time that changes, for as long as the app runs; null: none. Its name is only good to be compared. */
@OptIn(ExperimentalForeignApi::class)
fun watchNetworks(on: (String?) -> Unit) {
    val monitor = nw_path_monitor_create()
    nw_path_monitor_set_queue(monitor, dispatch_get_main_queue())
    nw_path_monitor_set_update_handler(monitor) { path ->
        if (nw_path_get_status(path) != nw_path_status_satisfied) on(null) else {
            val parts = mutableListOf<String>()
            // The first is the one that is used.
            nw_path_enumerate_interfaces(path) { i ->
                nw_interface_get_name(i)?.let { parts += it.toKString() }
                false
            }
            nw_path_enumerate_gateways(path) { g ->
                nw_endpoint_copy_address_string(g)?.let {
                    parts += it.toKString()
                    free(it)
                }
                true
            }
            on(parts.joinToString(" "))
        }
    }
    nw_path_monitor_start(monitor)
}
