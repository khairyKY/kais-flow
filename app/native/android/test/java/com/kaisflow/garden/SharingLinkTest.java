package com.kaisflow.garden;
import org.junit.Test;
import static org.junit.Assert.*;
public class SharingLinkTest {
 @Test public void invitationOpensConfirmation() { assertEquals("/join/K7QMR4TX",SharingLink.route("kaisflow://join/k7qmr4tx")); }
 @Test public void unrelatedAndMalformedLinksStayOut() {
  for(String raw:new String[]{null,"kaisflow://oauth/callback","https://evil.example/join/K7QMR4TX","kaisflow://join/short","kaisflow://join/../../settings","kaisflow://join/%4B7QMR4TX"}) assertNull(SharingLink.route(raw));
 }
}
