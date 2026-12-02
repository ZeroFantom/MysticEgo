package ru.isdarkline.mysticego.composelab
import org.junit.Assert.*
import org.junit.Test
class LabPolicyTest {
    @Test fun demoAxesAreBounded() {
        assertEquals(8, profileAxes().size)
        assertTrue(profileAxes().all { it in 0f..1f })
    }
    @Test fun reducedMotionDisablesTransition() {
        assertEquals(0, transitionMillis(true))
        assertEquals(180, transitionMillis(false))
    }
}
