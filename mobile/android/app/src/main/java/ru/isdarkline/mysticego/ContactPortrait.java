package ru.isdarkline.mysticego;

import android.content.Context;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.TextView;

/** Decorative layers are excluded from TalkBack. The enclosing row announces the contact. */
final class ContactPortrait extends FrameLayout {
    private final TextView initials;
    private final ImageView photo;
    private final boolean large;
    private final int[][] colors={{0xff5d3cab,0xff884e9f},{0xff254277,0xff255d82},
        {0xff96355c,0xff6a396a},{0xff18564f,0xff28646f},{0xff533888,0xff364580}};

    ContactPortrait(Context context){this(context,false);}
    ContactPortrait(Context context,boolean large){
        super(context);
        this.large=large;
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        int inset=MysticUi.dp(context,large?4:1);
        setPadding(inset,inset,inset,inset);
        setBackground(circle(new int[]{0xfff7dcff,0xff9365de,0xff584086,0xffc099ff}));
        initials=new TextView(context);
        initials.setGravity(Gravity.CENTER);
        initials.setTextSize(large?29:16);
        initials.setTextColor(Color.WHITE);
        initials.setTypeface(Typeface.create("sans-serif-medium",Typeface.NORMAL));
        initials.setSingleLine();
        initials.setAutoSizeTextTypeUniformWithConfiguration(9,large?29:16,1,android.util.TypedValue.COMPLEX_UNIT_SP);
        addView(initials,new FrameLayout.LayoutParams(-1,-1));
        photo=new ImageView(context);
        photo.setScaleType(ImageView.ScaleType.CENTER_CROP);
        photo.setBackground(circle(new int[]{Color.TRANSPARENT,Color.TRANSPARENT}));
        photo.setClipToOutline(true);
        addView(photo,new FrameLayout.LayoutParams(-1,-1));
    }

    private static GradientDrawable circle(int[] colors){
        GradientDrawable shape=new GradientDrawable(GradientDrawable.Orientation.TL_BR,colors);
        shape.setShape(GradientDrawable.OVAL);
        return shape;
    }
    private static String initial(String word){
        if(word.isEmpty())return "";
        int unit=word.codePointAt(0);
        return Character.isLetter(unit)?new String(Character.toChars(Character.toUpperCase(unit))):"";
    }
    void bind(PhoneBook.Contact contact,ContactPhotos loader,AuditCardBridge.Peer audit){
        String[] parts=contact.name.trim().split("\\s+");
        String text=initial(parts[0])+(parts.length>1?initial(parts[parts.length-1]):"");
        initials.setText(text.isEmpty()?"✦":text);
        initials.setBackground(circle(colors[Math.floorMod(contact.name.hashCode(),colors.length)]));
        // Revoke the old in-flight Contacts request before substituting the verified portrait.
        if(audit!=null&&audit.portrait!=0){
            loader.load(null,photo,large);
            photo.setImageResource(audit.portrait);
        }else loader.load(contact,photo,large);
    }

    /** Draw a local starfield and a short incoming signal. No personal data in the artwork. */
    static final class Sky extends FrameLayout {
        private final Paint brush=new Paint(Paint.ANTI_ALIAS_FLAG);
        private final float scale;
        private final Path star=new Path();
        private final RectF orbit=new RectF();
        private static final int[] TILTS={-15,19};
        private final boolean light,ringing;
        private RadialGradient glow;
        private android.animation.ValueAnimator signal;
        private float phase;
        private boolean played;

        Sky(Context context){this(context,false);}
        Sky(Context context,boolean ringing){
            super(context);
            this.ringing=ringing;
            light=new PhoneUi(context).light;
            scale=getResources().getDisplayMetrics().density;
            setWillNotDraw(false);
            setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
            for(int i=0;i<8;i++){
                double angle=i*Math.PI/4;
                float r=scale*(i%2==0?4f:1.35f);
                if(i==0)star.moveTo(r,0);
                else star.lineTo(r*(float)Math.cos(angle),r*(float)Math.sin(angle));
            }
            star.close();
        }

        @Override protected void onWindowVisibilityChanged(int visibility){
            super.onWindowVisibilityChanged(visibility);
            if(visibility!=VISIBLE){stopSignal();return;}
            if(!ringing||played||!android.animation.ValueAnimator.areAnimatorsEnabled())return;
            played=true;
            signal=android.animation.ValueAnimator.ofFloat(0f,1f);
            signal.setDuration(2100);
            signal.setRepeatCount(1);
            signal.addUpdateListener(value->{
                phase=(float)value.getAnimatedValue();
                invalidate();
            });
            signal.start();
        }

        private void stopSignal(){
            if(signal!=null){signal.cancel();signal=null;}
            phase=0f;
        }
        @Override protected void onDetachedFromWindow(){
            stopSignal();
            super.onDetachedFromWindow();
        }

        @Override protected void onSizeChanged(int width,int height,int oldWidth,int oldHeight){
            super.onSizeChanged(width,height,oldWidth,oldHeight);
            float rx=Math.min(width*.46f,144*scale),ry=Math.min(height*.21f,33*scale);
            orbit.set(-rx,-ry,rx,ry);
            glow=new RadialGradient(width/2f,height/2f,148*scale,
                    light?0x558568d2:0x995d4199,0x005d4199,Shader.TileMode.CLAMP);
        }
        @Override protected void onDraw(Canvas canvas){
            super.onDraw(canvas);
            float x=getWidth()/2f,y=getHeight()/2f;
            brush.setStyle(Paint.Style.FILL);
            brush.setShader(glow);
            canvas.drawRect(0,0,getWidth(),getHeight(),brush);
            brush.setShader(null);
            canvas.save();
            canvas.translate(x,y);
            brush.setStyle(Paint.Style.STROKE);
            for(int tilt:TILTS){
                canvas.save();canvas.rotate(tilt);
                brush.setColor(light?0x997047ae:0x99bca1ea);
                brush.setStrokeWidth(scale);
                canvas.drawOval(orbit,brush);
                if(tilt<0){
                    brush.setColor(light?0xff965428:0xffffdfa8);
                    brush.setStrokeWidth(scale*2.2f);
                    canvas.drawArc(orbit,360*phase-30,18,false,brush);
                }
                canvas.restore();
            }
            brush.setStyle(Paint.Style.FILL);
            for(int i=0;i<20;i++){
                float sx=(i%2==0?1:-1)*orbit.right*(.43f+((i*31)%61)/100f);
                float sy=y*((i*37)%156-78)/100f;
                brush.setColor(i%4==0?(light?0xff875421:0xffffdfa8):(light?0x998360c1:0x99d4b8ff));
                if(i%4==0){
                    canvas.save();canvas.translate(sx,sy);
                    float pulse=1f+.35f*(float)Math.sin(phase*Math.PI*2);
                    canvas.scale(pulse,pulse);canvas.drawPath(star,brush);canvas.restore();
                }else canvas.drawCircle(sx,sy,scale,brush);
            }
            canvas.restore();
        }
    }
}
