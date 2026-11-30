package ru.isdarkline.mysticego;

/** Navigation is not authorization. Only trusted fixed routes are permitted. */
final class MobileWorkspace {
    static final String AUDIT="audit";
    static final String ORCHESTRA="orchestra";
    private MobileWorkspace(){}
    static String normalize(String value){return ORCHESTRA.equals(value)?ORCHESTRA:AUDIT;}
    static String home(String value){return ORCHESTRA.equals(normalize(value))?MobileRoutes.ORIGIN+"/":MobileRoutes.HOME;}
    static String fromPage(String page){
        if(!MobileRoutes.trustedPage(page))return AUDIT;
        String path=java.net.URI.create(page).getPath();
        return path.equals("/audit-portal")||path.startsWith("/audit-portal/")?AUDIT:ORCHESTRA;
    }
}
