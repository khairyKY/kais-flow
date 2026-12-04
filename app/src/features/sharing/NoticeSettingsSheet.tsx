import { BottomSheet } from '../../components/BottomSheet'
import { Segmented } from '../../components/kit'
import { useToastStore } from '../../lib/toastStore'
import { useConnections } from './api'
import { setNoticeMode, useNoticeSettings } from './statusApi'
import { NOTICE_KINDS, NOTICE_MODES, NOTICE_MODE_NAME, modeOf, type NoticeMode } from './statusModel'
import './sharing.css'

export function NoticeSettingsSheet({ circleId, onClose }: { circleId: string; onClose: () => void }) {
 const { data: people = [] } = useConnections()
 const { data: settings = [] } = useNoticeSettings()
 const c = people.find(c => c.circle_id === circleId)
 if (!c) return null
 const st = settings.find(s => s.circle_id === circleId)
 return <BottomSheet onClose={onClose} title={`From ${c.partner_name}`}>
  {() => <div className="sh-sheet">
   <div className="sh-box">{NOTICE_KINDS.map(k => <div className="sh-row is-col" key={k.kind}>
    <span className="sh-grow">{k.title(c.partner_name)}<small>{k.sub(c.partner_name)}</small></span>
    <Segmented<NoticeMode> label={k.title(c.partner_name)} value={modeOf(st,k.kind)} options={NOTICE_MODES.map(value=>({value,label:NOTICE_MODE_NAME[value]}))} onChange={mode=>void setNoticeMode(circleId,k.kind,mode).catch(()=>useToastStore.getState().push({message:'That didn’t save. Check the connection and try again.'}))} />
   </div>)}</div>
   <div className="sh-cap">Everything starts Off. Quiet hours hold notices, then one line arrives when they end. Push also keeps the line on Today. Status is quiet; level changes, pausing and leaving are told in the app.</div>
  </div>}
 </BottomSheet>
}
